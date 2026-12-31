// Worker facet for compaction-limit: follows the server's `CompactionLimitConfig` and the session's held model
// providers, and contributes one `reserveTokens` override per model whose ceiling is below its catalog context window
// to `HarnessSettings`.

import { type Context, contribute, defineFacet, type Watchable } from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	HarnessSettings,
	type HeldThing,
	HeldThings,
	type Holding,
	type InterfaceHeld,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { CompactionLimitConfig } from "./contract.ts";
import { type CompactionPolicy, modelOverridesFor, type ProviderModels } from "./limit.ts";
import { compactionLimitPlugin } from "./plugin.ts";

/** A held model provider as the worker reads its info and models. */
type HeldModelProvider = InterfaceHeld<typeof ModelProvider>;

/** A watch of one state member of a held model provider (its info or its models). */
type MemberWatch =
	| Awaited<ReturnType<HeldModelProvider["ref"]["info"]["watch"]>>
	| Awaited<ReturnType<HeldModelProvider["ref"]["models"]["watch"]>>;

/** The model providers held with Use in `holding`, one per thing, with their references. */
function modelProviders(holding: Holding | undefined): readonly HeldModelProvider[] {
	if (holding === undefined) return [];
	const byThing = new Map<ProviderId, HeldModelProvider>();
	for (const things of holding.things.values()) {
		for (const held of things as readonly HeldThing[]) {
			if (held.implements !== ModelProvider.name || !held.granted.has("use")) continue;
			if (byThing.has(held.thing as ProviderId)) continue;
			byThing.set(held.thing as ProviderId, held as unknown as HeldModelProvider);
		}
	}
	return [...byThing.values()];
}

/** What one held provider says now, or `undefined` while its reference has no value to read. */
function readProvider(held: HeldModelProvider): ProviderModels | undefined {
	try {
		const info = held.ref.info.value;
		const models = held.ref.models.value;
		return {
			provider: held.thing,
			providerType: info.providerType,
			models: models.rows.map(({ model, contextWindow }) => ({ model, contextWindow })),
		};
	} catch {
		return undefined;
	}
}

/** The JSON-safe catalog snapshot of `holding`. */
function snapshot(holding: Holding | undefined): ProviderModels[] {
	const providers: ProviderModels[] = [];
	for (const held of modelProviders(holding)) {
		const read = readProvider(held);
		if (read !== undefined) providers.push(read);
	}
	return providers;
}

export default defineFacet((host) => {
	contribute(host, compactionLimitPlugin.id("settings"), (own) => {
		const policy = own.get(CompactionLimitConfig, {}).policy;
		const held = own.registry(HeldThings);
		// A native mirror of the registry, so the follow over it re-runs when the holding changes. Its initial `null` is a
		// value of its own (not `undefined`, which the follow waits on): the object goes live with an empty catalog.
		const holding = own.writable<Holding | null>(null);
		own.on(held, ({ value }) => holding.set(value ?? null));

		// Follow every held provider's `info` (provider type) and `models` (catalog context windows).
		const catalog: Watchable<ProviderModels[]> = own.follow(holding, async (current, observer, context) => {
			const providers = modelProviders(current ?? undefined);
			if (providers.length === 0) return { value: [], detach: () => {} };
			const watches: MemberWatch[] = [];
			for (const provider of providers) {
				for (const source of [provider.ref.info, provider.ref.models] as const) {
					try {
						watches.push(await source.watch(context));
					} catch (error) {
						if (context.abortSignal?.aborted === true) throw error;
					}
				}
			}
			const emit = (ctx: Context) => {
				const value = snapshot(current ?? undefined);
				observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, ctx);
			};
			for (const watch of watches) {
				watch.start(async (call, ctx) => {
					if (call.kind === "value") emit(ctx);
				});
			}
			return {
				value: snapshot(current ?? undefined),
				detach: () => {
					for (const watch of watches) void watch.stop();
				},
			};
		});

		const settings = own.derive([policy, catalog], ([currentPolicy, currentCatalog]) => ({
			compaction: {
				modelOverrides: modelOverridesFor(currentPolicy as CompactionPolicy, currentCatalog),
			},
		}));
		own.contribute(HarnessSettings, settings);
	});
});
