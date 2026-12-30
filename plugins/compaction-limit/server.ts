// Server facet for compaction-limit: watches `rock3r.compaction-limit.json`, reports every generation,
// and serves the derived `modelOverrides` to session workers via `CompactionLimitConfig`.

import { contribute, defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { ConfigFiles, configFile } from "@earendil-works/pi-roam/v1/server";
import { CONFIG_REPORTER, CompactionLimitFile, evaluateCompactionConfig } from "./config.server.ts";
import { CompactionLimitConfig } from "./contract.ts";
import { compactionLimitPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	self.contribute(ConfigFiles, [CompactionLimitFile]);

	contribute(host, compactionLimitPlugin.id("keeper"), (own) => {
		const file = configFile(own, CompactionLimitFile);
		own.on(own.follow(file.attach), ({ value: state }) => {
			const evaluated = evaluateCompactionConfig(state);
			file.report({
				generation: state.generation,
				reporter: CONFIG_REPORTER,
				entries: [...evaluated.entries],
			});
		});
	});

	host.serve(CompactionLimitConfig, (_params, principal, own) => {
		if (principal.kind !== "worker" && principal.kind !== "server") {
			throw forbidden("rock3r.compaction-limit: configuration is for session workers only");
		}
		const state = own.follow(configFile(own, CompactionLimitFile).attach);
		return {
			modelOverrides: own.derive([state], ([current]) => evaluateCompactionConfig(current).modelOverrides),
		};
	});
});
