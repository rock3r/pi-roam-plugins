// Server facet for retry-policy: watches `rock3r.retry-policy.json`, reports generations, and serves the
// evaluated retry policy to session workers.

import { contribute, defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { ConfigFiles, configFile } from "@earendil-works/pi-roam/v1/server";
import {
	CONFIG_REPORTER,
	DEFAULT_RETRY,
	DEFAULT_STREAM,
	evaluateRetryConfig,
	type ResolvedRetryConfig,
	RetryPolicyFile,
} from "./config.server.ts";
import { RetryPolicyConfig } from "./contract.ts";
import { retryPolicyPlugin } from "./plugin.ts";

const INITIAL: ResolvedRetryConfig = { retry: DEFAULT_RETRY, stream: DEFAULT_STREAM };

export default defineFacet((host, self) => {
	self.contribute(ConfigFiles, [RetryPolicyFile]);

	let current: ResolvedRetryConfig = INITIAL;
	const listeners = new Set<(config: ResolvedRetryConfig) => void>();

	contribute(host, retryPolicyPlugin.id("keeper"), (own) => {
		const file = configFile(own, RetryPolicyFile);
		own.on(own.follow(file.attach), ({ value: state }) => {
			const evaluated = evaluateRetryConfig(state);
			current = evaluated.config;
			for (const listener of listeners) listener(current);
			file.report({
				generation: state.generation,
				reporter: CONFIG_REPORTER,
				entries: [...evaluated.entries],
			});
		});
	});

	host.serve(RetryPolicyConfig, (_params, principal, own) => {
		if (principal.kind !== "worker" && principal.kind !== "server") {
			throw forbidden("rock3r.retry-policy: configuration is for session workers only");
		}
		const tick = own.writable(0);
		const notify = () => tick.set(tick.value + 1);
		own.open(
			async () => {
				listeners.add(notify);
				notify();
				return notify;
			},
			() => {
				listeners.delete(notify);
			},
		);
		return {
			retryPolicy: own.derive([tick], () => current.retry),
			streamOptions: own.derive([tick], () => current.stream),
		};
	});
});
