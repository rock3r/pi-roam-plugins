// Tests for retry-policy config evaluation: defaults, overrides, and validation.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_RETRY, DEFAULT_STREAM, evaluateRetryConfig, type RetryConfigState } from "../config.server.ts";

function fakeState(
	pi: RetryConfigState["layers"]["pi"],
	admin: RetryConfigState["layers"]["admin"] = { kind: "absent" },
): RetryConfigState {
	return { name: "rock3r.retry-policy.json", generation: 1, layers: { pi, admin }, problems: [] };
}

describe("evaluateRetryConfig", () => {
	it("returns aggressive defaults when no config file exists", () => {
		const { config, entries } = evaluateRetryConfig(fakeState({ kind: "absent" }));
		assert.deepEqual(entries, []);
		assert.deepEqual(config, { retry: { ...DEFAULT_RETRY }, stream: { ...DEFAULT_STREAM } });
	});

	it("applies overrides with admin layer taking precedence", () => {
		const { config, entries } = evaluateRetryConfig(
			fakeState(
				{
					kind: "read",
					value: {
						maxRetries: 15,
						baseDelayMs: 1_000,
						maxAgentDelayMs: 45_000,
						providerMaxRetries: 4,
						providerMaxRetryDelayMs: 30_000,
					},
					sources: [],
				},
				{ kind: "read", value: { maxRetries: 20 }, sources: [] },
			),
		);
		assert.deepEqual(entries, []);
		assert.deepEqual(config, {
			retry: { enabled: true, maxRetries: 20, baseDelayMs: 1_000, maxAgentDelayMs: 45_000 },
			stream: { maxRetries: 4, maxRetryDelayMs: 30_000 },
		});
	});

	it("reports invalid settings and keeps defaults for them", () => {
		const { config, entries } = evaluateRetryConfig(
			fakeState({
				kind: "read",
				value: { enabled: "yes", maxRetries: -1, baseDelayMs: 999_999_999, unknownKey: 1 },
				sources: [],
			}),
		);
		assert.equal(entries.length, 4);
		assert.deepEqual(config, { retry: { ...DEFAULT_RETRY }, stream: { ...DEFAULT_STREAM } });
	});
});
