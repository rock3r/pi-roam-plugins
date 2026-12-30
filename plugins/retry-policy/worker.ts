// Worker facet for retry-policy: follows the server's `RetryPolicyConfig` and contributes the
// aggressive retry policy to `HarnessSettings` (`retry` for Durable's attempt backoff, and `stream`
// for pi-ai's per-request provider retries).

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { HarnessSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { RetryPolicyConfig } from "./contract.ts";
import { retryPolicyPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contribute(host, retryPolicyPlugin.id("settings"), (own) => {
		const config = own.get(RetryPolicyConfig, {});
		own.contribute(
			HarnessSettings,
			own.derive([config.retryPolicy, config.streamOptions], ([retry, stream]) => ({
				retry: {
					enabled: retry.enabled,
					maxRetries: retry.maxRetries,
					baseDelayMs: retry.baseDelayMs,
					maxAgentDelayMs: retry.maxAgentDelayMs,
				},
				stream: {
					maxRetries: stream.maxRetries,
					maxRetryDelayMs: stream.maxRetryDelayMs,
				},
			})),
		);
	});
});
