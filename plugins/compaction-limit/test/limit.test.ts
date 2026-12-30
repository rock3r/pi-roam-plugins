// Tests for compaction-limit calculation and config file parsing.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type CompactionConfigState, evaluateCompactionConfig } from "../config.server.ts";
import { compactionLimits } from "../limit.ts";

function fakeState(
	pi: CompactionConfigState["layers"]["pi"],
	admin: CompactionConfigState["layers"]["admin"] = { kind: "absent" },
): CompactionConfigState {
	return { name: "rock3r.compaction-limit.json", generation: 1, layers: { pi, admin }, problems: [] };
}

describe("compactionLimits", () => {
	it("computes reserveTokens only for models whose window exceeds limit", () => {
		const { modelOverrides } = compactionLimits(400_000, {
			"provider-a": {
				"big-model": 1_000_000,
				"small-model": 200_000,
				"equal-model": 400_000,
			},
		});
		assert.deepEqual(modelOverrides, {
			"provider-a/big-model": { reserveTokens: 600_000 },
		});
	});
});

describe("evaluateCompactionConfig", () => {
	it("merges pi and admin layers and computes overrides", () => {
		const { modelOverrides, entries } = evaluateCompactionConfig(
			fakeState(
				{
					kind: "read",
					value: {
						limit: 400_000,
						windows: {
							"prov-1": { "model-a": 1_000_000, "model-b": 200_000 },
						},
					},
					sources: [],
				},
				{
					kind: "read",
					value: { limit: 350_000 },
					sources: [],
				},
			),
		);
		assert.deepEqual(entries, []);
		assert.deepEqual(modelOverrides, {
			"prov-1/model-a": { reserveTokens: 650_000 },
		});
	});

	it("reports invalid settings without leaking provider or model names", () => {
		const { modelOverrides, entries } = evaluateCompactionConfig(
			fakeState({
				kind: "read",
				value: {
					limit: 100,
					windows: { "secret-provider": { "secret-model": -5 } },
					unknownKey: true,
				},
				sources: [],
			}),
		);
		assert.deepEqual(modelOverrides, {});
		assert.equal(entries.length, 3);
		for (const entry of entries) {
			assert.equal(entry.text.includes("secret-provider"), false);
			assert.equal(entry.text.includes("secret-model"), false);
		}
	});
});
