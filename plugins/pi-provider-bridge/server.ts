// Server facet for pi-provider-bridge: watches `rock3r.pi-provider-bridge.json`, dynamically loads each
// configured Pi provider extension, registers reactive `CredentialFlows`, serves `BridgeCatalog`, and implements
// the generic `BridgeProviderKind` (`ModelProvider`).

import {
	type Api,
	contribute,
	defineFacet,
	epochOf,
	forbidden,
	invalid,
	type JsonValue,
	type Model,
	type PersonId,
	reportError,
	type Static,
	ThingId,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelProviderInfo,
	type ModelsRefreshedAt,
	PromptCache,
	type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { type ConfigEntryReport, ConfigFiles, configFile, thingServer } from "@earendil-works/pi-roam/v1/server";
import { type CredentialFlow, CredentialFlows } from "@earendil-works/pi-roam/v1/server/auth";
import {
	ModelDefinitions,
	ModelRows,
	modelInfo,
	modelRows,
	piAiFlow,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { BridgeConfigFile, CONFIG_REPORTER, evaluateBridgeConfig } from "./config.server.ts";
import { BridgeCatalog, type BridgedProviderSpec, BridgeProviderKind, flowForProvider } from "./contract.ts";
import { type LoadedExtensionProvider, loadExtensionModule, serverProviderOf } from "./extensions.ts";
import { messages } from "./messages.ts";
import { BridgeStore, serveBridgeStore } from "./own.server.ts";
import { piProviderBridgePlugin } from "./plugin.ts";

const Rows = piProviderBridgePlugin.local("model-rows", {
	version: 1,
	params: { thing: ThingId },
	members: { rows: ModelRows },
});

const Cache = piProviderBridgePlugin.thingValue(BridgeProviderKind, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

export default defineFacet((host, self) => {
	const loadedMap = new Map<string, LoadedExtensionProvider>();
	const catalogListeners = new Set<() => void>();
	const notifyCatalog = () => {
		for (const listener of catalogListeners) listener();
	};

	self.contribute(ConfigFiles, [BridgeConfigFile]);
	serveBridgeStore(host, (providerId) => loadedMap.get(providerId));

	host.serve(Rows, ({ thing }, object) => {
		const catalog = object.liveQuery(object.get(BridgeStore, {}).catalogs.one, { thing }, { first: 1 });
		return {
			rows: modelRows(
				object,
				object.derive([catalog], ([{ rows }]) =>
					(rows[0]?.models ?? []).map((model) => modelInfo(model as Model<Api>)),
				),
			),
		};
	});

	contribute(host, piProviderBridgePlugin.id("loader"), (own) => {
		const file = configFile(own, BridgeConfigFile);
		const flows = own.writable<readonly CredentialFlow[]>([]);
		let revision = 0;

		own.contribute(CredentialFlows, flows);

		own.on(own.follow(file.attach), ({ value: state }) => {
			const currentRevision = ++revision;
			const evaluated = evaluateBridgeConfig(state);
			void (async () => {
				const nextLoaded = new Map<string, LoadedExtensionProvider>();
				const reportEntries: ConfigEntryReport[] = [...evaluated.entries];

				for (let i = 0; i < evaluated.extensions.length; i += 1) {
					const entry = evaluated.extensions[i]!;
					try {
						const providers = await loadExtensionModule(entry);
						for (const provider of providers) {
							if (!nextLoaded.has(provider.id)) {
								nextLoaded.set(provider.id, provider);
							}
						}
					} catch (error) {
						reportError("rock3r.pi-provider-bridge: failed to load configured extension", error);
						reportEntries.push({
							at: `/extensions/${i}/module`,
							layer: "pi",
							status: "not-applied",
							text: "extension module could not be loaded",
						});
					}
				}

				if (currentRevision !== revision) return;
				loadedMap.clear();
				for (const [id, provider] of nextLoaded) loadedMap.set(id, provider);

				const nextFlows: CredentialFlow[] = [];
				for (const provider of loadedMap.values()) {
					nextFlows.push(
						piAiFlow(
							flowForProvider(provider.id),
							provider.method === "oauth"
								? {
										oauth: messages.message("providerName", provider.name),
										...(provider.deviceCode ? { deviceCode: true as const } : {}),
									}
								: { apiKey: messages.message("apiKeyOf", provider.name) },
							async () => serverProviderOf(provider),
						),
					);
				}
				flows.set(nextFlows);
				notifyCatalog();

				file.report({
					generation: state.generation,
					reporter: CONFIG_REPORTER,
					entries: reportEntries,
				});
			})();
		});
	});

	host.serve(BridgeCatalog, (_params, principal, own) => {
		if (principal.kind !== "person" && principal.kind !== "worker" && principal.kind !== "server") {
			throw forbidden("rock3r.pi-provider-bridge: catalog is unavailable to this caller");
		}
		const includeModule = principal.kind === "worker" || principal.kind === "server";
		const snapshot = (): Static<typeof BridgedProviderSpec>[] =>
			[...loadedMap.values()].map((provider) => ({
				id: provider.id,
				name: provider.name,
				method: provider.method,
				flow: flowForProvider(provider.id),
				module: includeModule ? provider.module : "",
				deviceCode: provider.deviceCode,
			}));
		const tick = own.writable(0);
		const notify = () => tick.set(tick.value + 1);
		own.open(
			async () => {
				catalogListeners.add(notify);
				return notify;
			},
			() => {
				catalogListeners.delete(notify);
			},
		);
		return {
			providers: own.derive([tick], () => snapshot()),
		};
	});

	const personOf = (by: { readonly kind: string; readonly person?: PersonId }): PersonId => {
		if (by.kind !== "person" || by.person === undefined) {
			throw invalid("args", "pi-provider-bridge: a person signs in to a bridged provider", {
				message: messages.message("finishSignIn"),
			});
		}
		return by.person;
	};

	thingServer(host, BridgeProviderKind, {
		policy: { restrict: {} },
		values: [Cache],
		implement: ({ thing, caller, self: object }) => {
			const store = object.get(BridgeStore, {});
			const login = object.liveQuery(store.logins.one, { thing }, { first: 1 });
			const catalog = object.liveQuery(store.catalogs.one, { thing }, { first: 1 });
			const cache = Cache.at(object, thing);
			return {
				info: object.derive([login], ([{ rows }]): ModelProviderInfo => {
					const row = rows[0];
					const providerId = row?.provider ?? "";
					const loaded = loadedMap.get(providerId);
					return {
						providerType: providerId as ProviderTypeId,
						providerName: loaded?.name ?? (providerId || "Pi provider"),
						method: row?.method ?? loaded?.method ?? "api_key",
						status: row === undefined || row.failed || loaded === undefined ? "signInAgain" : "signedIn",
						catalog: { kind: "listed" },
					};
				}),
				models: object.list("models", object.get(Rows, { thing }).rows).value,
				modelsRefreshedAt: object.derive([catalog], ([{ rows }]): ModelsRefreshedAt => {
					const at = rows[0]?.checkedAt ?? 0;
					return at === 0 ? { kind: "never" } : { kind: "refreshed", at: epochOf(at) };
				}),
				authorize: (_args, ctx) => store.authorize({ thing }, ctx),
				signInAgain: async ({ attempt }, ctx) => {
					const rows = login.value.rows;
					const providerId = rows[0]?.provider;
					if (providerId === undefined) {
						throw invalid("args", "pi-provider-bridge: missing provider id", {
							message: messages.message("notSignedIn"),
						});
					}
					return store.signIn(
						{
							signIn: {
								thing,
								provider: providerId,
								person: personOf(caller),
								attempt,
								flow: flowForProvider(providerId),
							},
							again: true,
						},
						ctx,
					);
				},
				refreshModels: (_args, ctx) => store.refresh({ thing }, ctx),
				promptCache: cache.value,
				setPromptCache: (change, ctx) => setPromptCache(cache, change, ctx),
			};
		},
		making: async ({ thing, input, by }, ctx) => {
			const store = await ctx.get(BridgeStore, {});
			const signIn = {
				thing,
				provider: input.provider,
				person: personOf(by),
				attempt: input.attempt,
				flow: flowForProvider(input.provider),
			};
			await store.signIn({ signIn, again: false }, ctx);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(BridgeStore, {})).remove({ thing }, ctx);
		},
	});

	self.contribute(ModelDefinitions, [
		{
			kind: BridgeProviderKind.name,
			definition: async (thing, model, ctx) =>
				((await (await ctx.get(BridgeStore, {})).definition({ thing, model }, ctx)) ?? undefined) as
					| JsonValue
					| undefined,
		},
	]);
});
