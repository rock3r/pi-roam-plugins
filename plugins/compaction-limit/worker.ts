// Worker facet for compaction-limit: follows the server's `CompactionLimitConfig` and contributes
// per-model compaction reserve overrides to `HarnessSettings`.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { HarnessSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { CompactionLimitConfig } from "./contract.ts";
import { compactionLimitPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contribute(host, compactionLimitPlugin.id("settings"), (own) => {
		const config = own.get(CompactionLimitConfig, {});
		own.contribute(
			HarnessSettings,
			own.derive([config.modelOverrides], ([modelOverrides]) => ({ compaction: { modelOverrides } })),
		);
	});
});
