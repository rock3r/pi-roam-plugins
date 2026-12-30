// Computes per-model reserveTokens overrides from a token ceiling and model context windows.
// Durable compacts above `contextWindow - reserveTokens`, so each large-window model gets its own reserve
// while models with smaller windows keep their defaults.

/** Per-provider map of model id to context window size in tokens. */
export type ContextWindows = Readonly<Record<string, Readonly<Record<string, number>>>>;

/** Compaction overrides shaped for `HarnessSettings.compaction`. */
export type CompactionModelOverrides = Record<string, { readonly reserveTokens: number }>;

/** Default compaction ceiling when not set in config. */
export const DEFAULT_COMPACTION_LIMIT = 400_000;

export function compactionLimits(
	limit: number,
	windows: ContextWindows,
): { readonly modelOverrides: CompactionModelOverrides } {
	const modelOverrides: CompactionModelOverrides = {};
	if (!Number.isFinite(limit) || limit <= 0) return { modelOverrides };
	for (const [provider, models] of Object.entries(windows)) {
		for (const [model, contextWindow] of Object.entries(models)) {
			if (Number.isFinite(contextWindow) && contextWindow > limit) {
				modelOverrides[`${provider}/${model}`] = { reserveTokens: Math.floor(contextWindow - limit) };
			}
		}
	}
	return { modelOverrides };
}
