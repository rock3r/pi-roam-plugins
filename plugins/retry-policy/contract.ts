// Remote contract carrying the evaluated retry policy from the server's config to session workers.

import { bool, int, obj, Server } from "@earendil-works/pi-roam/v1";
import { retryPolicyPlugin } from "./plugin.ts";

/** Durable's generation retry policy (subset of pi-durable's `ConversationRetryPolicy`). */
export const RetryPolicyShape = obj({
	enabled: bool(),
	maxRetries: int({ min: 0, max: 100 }),
	baseDelayMs: int({ min: 0, max: 600_000 }),
	maxAgentDelayMs: int({ min: 0, max: 600_000 }),
});

/** pi-ai's per-request provider retry options (`StreamOptions.maxRetries` / `maxRetryDelayMs`). */
export const StreamRetryShape = obj({
	maxRetries: int({ min: 0, max: 50 }),
	maxRetryDelayMs: int({ min: 0, max: 600_000 }),
});

/** Evaluated retry settings served by the server facet to session workers. */
export const RetryPolicyConfig = retryPolicyPlugin.remote("config", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: {
		retryPolicy: RetryPolicyShape,
		streamOptions: StreamRetryShape,
	},
});
