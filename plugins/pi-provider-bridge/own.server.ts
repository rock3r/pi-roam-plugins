// Server-only store for bridged Pi provider credentials and model catalogs.

import {
	arr,
	BACKGROUND_CONTEXT,
	bool,
	type Context,
	type Credential,
	type Ctx,
	EpochMs,
	eq,
	type FacetHost,
	json,
	method,
	NO_TIME,
	num,
	obj,
	oneOf,
	PersonId,
	type PiRoamPrincipal,
	PluginError,
	queries,
	query,
	reportError,
	sleep,
	str,
	ThingId,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { AttemptId, FlowName } from "@earendil-works/pi-roam/v1/auth";
import { RequestAuth } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import {
	authorizeStored,
	CredentialChange,
	type CredentialRow,
	type StoredCredential,
	settleStored,
	usableModels,
} from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { type LoadedExtensionProvider, modelsFromLoaded, serverProviderOf } from "./extensions.ts";
import { messages } from "./messages.ts";
import { piProviderBridgePlugin } from "./plugin.ts";

const Method = oneOf("oauth", "api_key");

const Logins = piProviderBridgePlugin.table("logins", {
	version: 1,
	columns: {
		thing: ThingId,
		provider: str(),
		token: str(),
		method: str<"oauth" | "api_key">(),
		failedAt: EpochMs,
		holder: str(),
	},
	key: ["thing"],
});

const Catalogs = piProviderBridgePlugin.table("catalogs", {
	version: 1,
	columns: {
		thing: ThingId,
		models: json(arr(unknown()), { version: 1 }),
		entry: json(unknown(), { version: 1 }),
		checkedAt: num(),
	},
	key: ["thing"],
});

const SignIn = obj({ thing: ThingId, provider: str({ min: 1 }), person: PersonId, attempt: AttemptId, flow: FlowName });
const One = obj({ thing: ThingId });

export const BridgeStore = piProviderBridgePlugin.local("store", {
	version: 1,
	params: {},
	members: {
		logins: queries(obj({ thing: ThingId, provider: str(), method: Method, failed: bool() }), { one: One }),
		catalogs: queries(obj({ thing: ThingId, models: arr(unknown()), checkedAt: num() }), { one: One }),
		signIn: method(obj({ signIn: SignIn, again: bool() })),
		remove: method(One),
		authorize: method(One, RequestAuth),
		refresh: method(One),
		definition: method(obj({ thing: ThingId, model: str() }), unknown()),
		settle: method(obj({ thing: ThingId, token: str(), change: CredentialChange }), bool()),
	},
});

const REFRESH_MS = 4 * 60 * 60_000;
const REFRESH_LIMIT_MS = 60_000;

export function serveBridgeStore(
	host: FacetHost<PiRoamPrincipal>,
	getLoaded: (providerId: string) => LoadedExtensionProvider | undefined,
): void {
	host.serve(
		BridgeStore,
		(_params, self) => {
			const logins = self.table(Logins);
			const catalogs = self.table(Catalogs);
			const secrets = self.get(Secrets, {});
			const runtime = self.registry(ServerRuntime);
			const read = (thing: ThingId, context: Context) => self.tx((tx) => tx.get(logins, { thing }), context);
			const lines = new Map<ThingId, Promise<unknown>>();
			const inLine = <T>(thing: ThingId, run: () => Promise<T>): Promise<T> => {
				const next = (lines.get(thing) ?? Promise.resolve()).then(run, run);
				const settled = next.then(
					() => undefined,
					() => undefined,
				);
				lines.set(thing, settled);
				void settled.then(() => {
					if (lines.get(thing) === settled) lines.delete(thing);
				});
				return next;
			};

			const requireLoaded = (providerId: string): LoadedExtensionProvider => {
				const found = getLoaded(providerId);
				if (found === undefined) throw refusal("provider-not-loaded", messages.message("providerNotLoaded"));
				return found;
			};

			const rowOf = (thing: ThingId): CredentialRow => {
				const { host: server } = runtime.value;
				return {
					secrets,
					host: server,
					step: (decide, context) =>
						self.tx(async (tx) => {
							const found = await tx.get(logins, { thing });
							const { change, answer } = decide(found);
							if (change !== undefined && found !== undefined) {
								tx.update(
									logins,
									{ thing },
									{
										...(change.method === undefined ? {} : { method: change.method }),
										...(change.holder === undefined ? {} : { holder: change.holder }),
										...(change.failedAt === undefined ? {} : { failedAt: change.failedAt }),
									},
								);
							}
							return answer;
						}, context),
					settleLater: (token, change) =>
						server.root(
							async (ctx) => (await ctx.get(BridgeStore, {})).settle({ thing, token, change }, ctx),
							BACKGROUND_CONTEXT,
						),
					models: async () => [],
				};
			};

			const authorize = async (thing: ThingId, ctx: Ctx<PiRoamPrincipal>) => {
				const row = await read(thing, ctx);
				if (row === undefined) throw refusal("no-login", messages.message("notSignedIn"));
				const loaded = requireLoaded(row.provider);
				const auth = await authorizeStored(
					row satisfies StoredCredential,
					serverProviderOf(loaded),
					rowOf(thing),
					ctx,
				);
				return { row, loaded, auth };
			};

			const refresh = (thing: ThingId, ctx: Ctx<PiRoamPrincipal>) =>
				inLine(thing, async () => {
					await authorize(thing, ctx);
					const row = (await read(thing, ctx))!;
					const loaded = requireLoaded(row.provider);
					const credential = await withSecret(
						secrets,
						{ thing, token: row.token },
						(bytes) => JSON.parse(new TextDecoder().decode(bytes)) as Credential,
						ctx,
					);
					const { config } = loaded;
					const before = await self.tx((tx) => tx.get(catalogs, { thing }), ctx);
					let entry: unknown = before?.entry ?? null;
					const stored = entry;
					let models = modelsFromLoaded(loaded, config.models ?? []);
					if (config.refreshModels !== undefined) {
						const signal = AbortSignal.timeout(REFRESH_LIMIT_MS);
						const listed = await config.refreshModels({
							credential,
							stored: stored ?? undefined,
							allowNetwork: true,
							force: true,
							signal,
							publish: async ({ persist, update }: { persist?: unknown; update?: () => void }) => {
								if (persist !== undefined) entry = persist;
								update?.();
								return true;
							},
						});
						models = modelsFromLoaded(loaded, listed);
						if (entry === stored) throw refusal("refresh-failed", messages.message("refreshFailed"));
					}
					models = config.oauth?.modifyModels?.(models, credential) ?? models;
					const usable = usableModels(models, `pi-provider-bridge: ${loaded.id}`);
					const plain = JSON.parse(JSON.stringify({ usable, entry })) as { usable: unknown[]; entry: unknown };
					await self.tx(async (tx) => {
						if ((await tx.get(logins, { thing })) === undefined) return;
						tx.put(catalogs, { thing, models: plain.usable, entry: plain.entry, checkedAt: Date.now() });
					}, ctx);
				});

			self.open(
				async (ctx) => {
					for (const row of await self.tx((tx) => allOf(tx.rows(logins, query(Logins))), ctx)) {
						await secrets.keepOnly({ thing: row.thing, tokens: [row.token] }, ctx);
					}
				},
				() => {},
			);

			self.onLive(async (ctx) => {
				for (;;) {
					const due = await self.tx(async (tx) => {
						const checked = new Map(
							(await allOf(tx.rows(catalogs, query(Catalogs)))).map((row) => [row.thing, row.checkedAt]),
						);
						return (await allOf(tx.rows(logins, query(Logins)))).filter(
							(row) => row.failedAt === 0 && Date.now() - (checked.get(row.thing) ?? 0) > REFRESH_MS,
						);
					}, ctx);
					for (const { thing } of due) {
						await refresh(thing, ctx).catch((error: unknown) => {
							ctx.abortSignal?.throwIfAborted();
							reportError(`pi-provider-bridge: ${thing}: models were not refreshed`, nameOf(error), ctx);
						});
					}
					await sleep(15 * 60_000, ctx);
				}
			});

			return {
				logins: self.queries(
					logins,
					{
						map: ({ thing, provider, method: how, failedAt }) => ({
							thing,
							provider,
							method: how,
							failed: failedAt > 0,
						}),
					},
					{ one: ({ thing }: { thing: ThingId }) => query(Logins).where((row) => eq(row.thing, thing)) },
				),
				catalogs: self.queries(
					catalogs,
					{ map: ({ thing, models, checkedAt }) => ({ thing, models, checkedAt }) },
					{ one: ({ thing }: { thing: ThingId }) => query(Catalogs).where((row) => eq(row.thing, thing)) },
				),
				signIn: async ({ signIn: { thing, provider, person, attempt, flow }, again }, ctx) => {
					const known = await read(thing, ctx);
					if (again !== (known !== undefined)) throw refusal("no-login", messages.message("notSignedIn"));
					const loaded = requireLoaded(provider);
					const { token, metadata } = await saveSignInCredential(
						{ person, attempt, flow, thing, binding: "unbound" },
						(value) => ({ value, metadata: (value as Credential).type }),
						ctx,
					);
					const previous = await self.tx(async (tx) => {
						const row = await tx.get(logins, { thing });
						tx.put(logins, { thing, provider, token, method: metadata, failedAt: NO_TIME, holder: "" });
						if (row === undefined) {
							const models = modelsFromLoaded(loaded, loaded.config.models ?? []);
							tx.put(catalogs, { thing, models, entry: null, checkedAt: 0 });
						}
						return row;
					}, ctx);
					if (previous !== undefined) {
						await secrets.remove({ thing, token: previous.token }, ctx).catch(() => undefined);
					}
					const { host: server } = runtime.value;
					void server
						.root(async (root) => (await root.get(BridgeStore, {})).refresh({ thing }, root), BACKGROUND_CONTEXT)
						.catch((error: unknown) =>
							reportError(
								`pi-provider-bridge: ${provider}: models were not refreshed`,
								nameOf(error),
								BACKGROUND_CONTEXT,
							),
						);
					return null;
				},
				remove: async ({ thing }, ctx) => {
					await self.tx(async (tx) => {
						tx.delete(logins, { thing });
						tx.delete(catalogs, { thing });
					}, ctx);
					return null;
				},
				authorize: ({ thing }, ctx) => inLine(thing, async () => (await authorize(thing, ctx)).auth),
				refresh: async ({ thing }, ctx) => {
					await refresh(thing, ctx);
					return null;
				},
				definition: async ({ thing, model }, ctx) => {
					const row = await self.tx((tx) => tx.get(catalogs, { thing }), ctx);
					return row?.models.find((found) => (found as { id?: unknown }).id === model) ?? null;
				},
				settle: ({ thing, token, change }, ctx) => settleStored(rowOf(thing), token, change, ctx),
			};
		},
		{ untraced: true },
	);
}

async function allOf<T>(rows: AsyncIterable<T>): Promise<T[]> {
	const all: T[] = [];
	for await (const row of rows) all.push(row);
	return all;
}

function nameOf(error: unknown): string {
	return error instanceof PluginError ? error.code : error instanceof Error ? error.name : "unknown";
}

function refusal(code: string, message: ReturnType<typeof messages.message>): PluginError {
	return new PluginError(piProviderBridgePlugin.id(code), `pi-provider-bridge: ${code}`, { message });
}
