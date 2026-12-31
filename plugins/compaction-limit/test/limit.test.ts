// Tests for compaction-limit calculation, family classification, and config file parsing.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type CompactionConfigState, evaluateCompactionConfig } from "../config.server.ts";
import {
	type CompactionPolicy,
	DEFAULT_FAMILY_LIMITS,
	DEFAULT_POLICY,
	effectiveLimit,
	familyOf,
	formatTokens,
	modelOverridesFor,
	type ProviderModels,
} from "../limit.ts";

function fakeState(
	pi: CompactionConfigState["layers"]["pi"],
	admin: CompactionConfigState["layers"]["admin"] = { kind: "absent" },
): CompactionConfigState {
	return { name: "rock3r.compaction-limit.json", generation: 1, layers: { pi, admin }, problems: [] };
}

const POLICY: CompactionPolicy = {
	limit: 500_000,
	families: { anthropic: 400_000, gemini: 500_000, openai: 300_000 },
	models: { "prov-exact/special-model": 250_000 },
};

describe("familyOf", () => {
	it("classifies Anthropic, Gemini and OpenAI models by model id", () => {
		assert.equal(familyOf("opencode-go", "claude-haiku-5-5"), "anthropic");
		assert.equal(familyOf(undefined, "claude-fable-5"), "anthropic");
		assert.equal(familyOf("google", "gemini-4-neon"), "gemini");
		assert.equal(familyOf("openai-codex", "gpt-6.3-astra"), "openai");
		assert.equal(familyOf("openai", "o3-mini"), "openai");
		assert.equal(familyOf("openai", "codex-1"), "openai");
	});

	it("falls back to the provider type or name", () => {
		assert.equal(familyOf("anthropic", "some-local-model"), "anthropic");
		assert.equal(familyOf("Google", "some-local-model"), "gemini");
		assert.equal(familyOf("OpenAI Codex", "astra"), "openai");
	});

	it("leaves unlisted models unclassified", () => {
		assert.equal(familyOf("zai", "glm-5"), null);
		assert.equal(familyOf("compatible", "llama-4"), null);
	});
});

describe("effectiveLimit", () => {
	it("caps an Anthropic model at 400k and computes Durable's reserveTokens", () => {
		const limit = effectiveLimit(POLICY, {
			provider: "prov-1",
			providerType: "anthropic",
			model: "claude-opus-5-6",
			contextWindow: 1_000_000,
		});
		assert.deepEqual(limit.rule, { limit: 400_000, source: "family", family: "anthropic" });
		assert.equal(limit.overridden, true);
		assert.equal(limit.reserveTokens, 600_000);
		assert.equal(limit.cap, 400_000);
	});

	it("caps a Gemini model at 500k and an OpenAI model at 300k", () => {
		const gemini = effectiveLimit(POLICY, {
			provider: "prov-g",
			providerType: "google",
			model: "gemini-4-neon",
			contextWindow: 1_048_576,
		});
		assert.equal(gemini.overridden, true);
		assert.equal(gemini.reserveTokens, 548_576);
		assert.equal(gemini.cap, 500_000);

		const openai = effectiveLimit(POLICY, {
			provider: "prov-o",
			providerType: "openai-codex",
			model: "gpt-6.3-astra",
			contextWindow: 1_000_000,
		});
		assert.equal(openai.overridden, true);
		assert.equal(openai.reserveTokens, 700_000);
		assert.equal(openai.cap, 300_000);
	});

	it("uses the 500k default for an unlisted model family", () => {
		const limit = effectiveLimit(POLICY, {
			provider: "prov-z",
			providerType: "zai",
			model: "glm-5",
			contextWindow: 1_000_000,
		});
		assert.deepEqual(limit.rule, { limit: 500_000, source: "default", family: null });
		assert.equal(limit.reserveTokens, 500_000);
	});

	it("prefers an exact provider/model override", () => {
		const limit = effectiveLimit(POLICY, {
			provider: "prov-exact",
			providerType: "anthropic",
			model: "special-model",
			contextWindow: 1_000_000,
		});
		assert.deepEqual(limit.rule, { limit: 250_000, source: "model", family: null });
		assert.equal(limit.reserveTokens, 750_000);
	});

	it("does not override a model whose window is at or below its ceiling", () => {
		const limit = effectiveLimit(POLICY, {
			provider: "prov-1",
			providerType: "anthropic",
			model: "claude-small",
			contextWindow: 200_000,
		});
		assert.equal(limit.overridden, false);
		assert.equal(limit.reserveTokens, 0);
		assert.equal(limit.cap, 200_000 - 16_384);
	});
});

describe("modelOverridesFor", () => {
	it("emits one reserveTokens override per large-window model and none for small windows", () => {
		const providers: ProviderModels[] = [
			{
				provider: "prov-g",
				providerType: "google",
				models: [{ model: "gemini-4-neon", contextWindow: 1_048_576 }],
			},
			{
				provider: "prov-a",
				providerType: "anthropic",
				models: [
					{ model: "claude-opus-5-6", contextWindow: 1_000_000 },
					{ model: "claude-small", contextWindow: 200_000 },
				],
			},
			{
				provider: "prov-z",
				providerType: "zai",
				models: [{ model: "glm-5", contextWindow: 1_000_000 }],
			},
		];
		assert.deepEqual(modelOverridesFor(POLICY, providers), {
			"prov-g/gemini-4-neon": { reserveTokens: 548_576 },
			"prov-a/claude-opus-5-6": { reserveTokens: 600_000 },
			"prov-z/glm-5": { reserveTokens: 500_000 },
		});
	});
});

describe("formatTokens", () => {
	it("formats token counts as people read them", () => {
		assert.equal(formatTokens(400_000), "400K");
		assert.equal(formatTokens(1_000_000), "1M");
		assert.equal(formatTokens(1_048_576), "1.05M");
		assert.equal(formatTokens(16_384), "16.4K");
		assert.equal(formatTokens(500), "500");
	});
});

describe("evaluateCompactionConfig", () => {
	it("defaults to the built-in policy with no configuration", () => {
		const { policy, entries } = evaluateCompactionConfig(fakeState({ kind: "absent" }));
		assert.deepEqual(entries, []);
		assert.deepEqual(policy, DEFAULT_POLICY);
		assert.deepEqual(policy.families, DEFAULT_FAMILY_LIMITS);
	});

	it("merges pi and admin layers, family by family and model by model", () => {
		const { policy, entries } = evaluateCompactionConfig(
			fakeState(
				{
					kind: "read",
					value: {
						limit: 450_000,
						families: { anthropic: 420_000, openai: 320_000 },
						models: { "prov-a/model-a": 310_000, "prov-b/model-b": 150_000 },
					},
					sources: [],
				},
				{
					kind: "read",
					value: {
						limit: 400_000,
						families: { anthropic: 390_000 },
						models: { "prov-a/model-a": 305_000 },
					},
					sources: [],
				},
			),
		);
		assert.deepEqual(entries, []);
		assert.deepEqual(policy, {
			limit: 400_000,
			families: { anthropic: 390_000, gemini: 500_000, openai: 320_000 },
			models: { "prov-a/model-a": 305_000, "prov-b/model-b": 150_000 },
		});
	});

	it("accepts exact override keys whose model id contains slashes", () => {
		const { policy, entries } = evaluateCompactionConfig(
			fakeState({
				kind: "read",
				value: { models: { "prov-a/vendor/model": 250_000 } },
				sources: [],
			}),
		);
		assert.deepEqual(entries, []);
		assert.deepEqual(policy.models, { "prov-a/vendor/model": 250_000 });
	});

	it("reports invalid and obsolete settings without leaking provider or model names", () => {
		const { policy, entries } = evaluateCompactionConfig(
			fakeState({
				kind: "read",
				value: {
					limit: 100,
					families: { secretfamily: 400_000, anthropic: -5 },
					models: { "secret-provider/secret-model": -5, invalid: 500_000 },
					windows: { "secret-provider": { "secret-model": 1_000_000 } },
					unknownKey: true,
				},
				sources: [],
			}),
		);
		assert.deepEqual(policy, DEFAULT_POLICY);
		assert.equal(entries.length, 7);
		for (const entry of entries) {
			assert.equal(entry.text.includes("secret-provider"), false);
			assert.equal(entry.text.includes("secret-model"), false);
			assert.equal(entry.text.includes("secretfamily"), false);
		}
	});
});
