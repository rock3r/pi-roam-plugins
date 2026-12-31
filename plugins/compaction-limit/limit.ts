// Compaction ceilings by model family and exact model, computed from the model catalog's real context windows.
//
// Durable's compaction policy is per model: `reserveTokens` is subtracted from the model's context window and
// compaction starts above `contextWindow - reserveTokens`. An absolute ceiling (say 300k) therefore becomes
// `reserveTokens = contextWindow - ceiling`, which needs each model's context window. Those are read from the
// session's model providers in the worker (and from `useSessionModels` in the page) instead of a hand-kept map of
// provider ids and window sizes, so a re-added provider or a refreshed catalog can never silently stop matching.

/** A model family with a ceiling of its own. */
export const FAMILIES = ["anthropic", "gemini", "openai"] as const;

/** One of the configured model families. */
export type Family = (typeof FAMILIES)[number];

/** Token ceilings per family. */
export type FamilyLimits = { readonly [F in Family]: number };

/** The ceilings resolved from the configuration file: a default, per family, and exact `<provider>/<model>` overrides. */
export type CompactionPolicy = {
	readonly limit: number;
	readonly families: FamilyLimits;
	readonly models: Readonly<Record<string, number>>;
};

/** The default ceiling for every model not matched by a family or exact override. */
export const DEFAULT_COMPACTION_LIMIT = 500_000;

/** The built-in family ceilings (the local configuration file sets the same values explicitly). */
export const DEFAULT_FAMILY_LIMITS: FamilyLimits = {
	anthropic: 400_000,
	gemini: 500_000,
	openai: 300_000,
};

/** The policy with no configuration file at all. */
export const DEFAULT_POLICY: CompactionPolicy = {
	limit: DEFAULT_COMPACTION_LIMIT,
	families: DEFAULT_FAMILY_LIMITS,
	models: {},
};

/** Durable's default `reserveTokens` when a model has no override (pi-durable's `DEFAULT_COMPACTION_POLICY`). */
export const DURABLE_DEFAULT_RESERVE_TOKENS = 16_384;

/** What identifies a model to the limit calculation. `hint` is its provider type or display name (for the family). */
export type ModelIdentity = {
	/** The provider's id (its Pi Roam thing id): the first half of an exact override's key. */
	readonly provider: string;
	/** The provider type (`google`, `anthropic`, `openai-codex`, `compatible`, ...) or its display name. */
	readonly providerType?: string | undefined;
	readonly model: string;
	readonly contextWindow: number;
};

/** A model's catalog entry as the worker reads it from its model provider (plain JSON for the worker's settings derive). */
export type ProviderModels = {
	provider: string;
	providerType: string;
	models: { model: string; contextWindow: number }[];
};

/** Which rule capped a model, and with which ceiling. */
export type LimitRule = {
	readonly limit: number;
	readonly source: "model" | "family" | "default";
	readonly family: Family | null;
};

/** A model's effective compaction limit, as the worker applies it and the page shows it. */
export type EffectiveLimit = {
	readonly rule: LimitRule;
	/** Whether this plugin overrides Durable's reserve for the model (its window is larger than the ceiling). */
	readonly overridden: boolean;
	/** The `reserveTokens` override written to Durable's settings; `0` when `overridden` is false. */
	readonly reserveTokens: number;
	/** The token count above which Durable's blocking compaction starts. */
	readonly cap: number;
};

/**
 * The family of a model: first its model id (`claude`, `gemini`, `gpt`/`o1`/`codex`), then its provider type or
 * name (`anthropic`, `google`, `openai`/`codex`). `null` when it is none of the configured families.
 */
export function familyOf(hint: string | undefined, model: string): Family | null {
	const m = model.toLowerCase();
	if (/claude/i.test(m)) return "anthropic";
	if (/gemini/i.test(m)) return "gemini";
	if (/gpt|chatgpt|codex/i.test(m) || /(^|[/_.-])o[1-9]([/_.-]|$)/i.test(m)) return "openai";
	const h = (hint ?? "").toLowerCase();
	if (h.includes("anthropic") || h.includes("claude")) return "anthropic";
	if (h.includes("google") || h.includes("gemini")) return "gemini";
	if (h.includes("openai") || h.includes("codex")) return "openai";
	return null;
}

/** Which limit rule applies to `model`: exact `<provider>/<model>` override, its family's ceiling, else the default. */
export function limitRuleFor(
	policy: CompactionPolicy,
	model: Pick<ModelIdentity, "provider" | "providerType" | "model">,
): LimitRule {
	const exact = policy.models[`${model.provider}/${model.model}`];
	if (exact !== undefined) return { limit: exact, source: "model", family: null };
	const family = familyOf(model.providerType, model.model);
	if (family !== null) return { limit: policy.families[family], source: "family", family };
	return { limit: policy.limit, source: "default", family: null };
}

/**
 * A model's effective compaction limit. When the ceiling is below the model's context window, the plugin writes
 * `reserveTokens = contextWindow - ceiling`; otherwise Durable's default reserve leaves the threshold where it was.
 */
export function effectiveLimit(policy: CompactionPolicy, model: ModelIdentity): EffectiveLimit {
	const rule = limitRuleFor(policy, model);
	const contextWindow = Number.isFinite(model.contextWindow) ? Math.max(Math.floor(model.contextWindow), 0) : 0;
	if (contextWindow > rule.limit) {
		const reserveTokens = Math.max(Math.floor(contextWindow - rule.limit), 1);
		return { rule, overridden: true, reserveTokens, cap: Math.max(contextWindow - reserveTokens, 0) };
	}
	return {
		rule,
		overridden: false,
		reserveTokens: 0,
		cap: Math.max(contextWindow - DURABLE_DEFAULT_RESERVE_TOKENS, 0),
	};
}

/** Durable's `compaction.modelOverrides`: one `reserveTokens` per model whose window exceeds its ceiling. */
export function modelOverridesFor(
	policy: CompactionPolicy,
	providers: readonly ProviderModels[],
): Record<string, { readonly reserveTokens: number }> {
	const overrides: Record<string, { readonly reserveTokens: number }> = {};
	for (const provider of providers) {
		for (const model of provider.models) {
			const effective = effectiveLimit(policy, {
				provider: provider.provider,
				providerType: provider.providerType,
				model: model.model,
				contextWindow: model.contextWindow,
			});
			if (effective.overridden) {
				overrides[`${provider.provider}/${model.model}`] = { reserveTokens: effective.reserveTokens };
			}
		}
	}
	return overrides;
}

/** A token count as people read it: "400K", "1M", "1.25M". */
export function formatTokens(tokens: number): string {
	const value = Math.max(Math.floor(tokens), 0);
	if (value >= 1_000_000) {
		const millions = value / 1_000_000;
		return `${Number.isInteger(millions) ? millions : millions.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}M`;
	}
	if (value >= 1_000) {
		const thousands = value / 1_000;
		return `${Number.isInteger(thousands) ? thousands : thousands.toFixed(1).replace(/\.0$/, "")}K`;
	}
	return String(value);
}
