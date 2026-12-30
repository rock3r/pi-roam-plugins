// Remote contract carrying resolved compaction overrides from the server's config file to session workers.

import { int, map, obj, Server } from "@earendil-works/pi-roam/v1";
import { compactionLimitPlugin } from "./plugin.ts";

/** Per-model reserve token override passed to Durable's compaction settings. */
export const ModelOverride = obj({ reserveTokens: int({ min: 1 }) });

/** Live compaction overrides served by the server facet to session workers. */
export const CompactionLimitConfig = compactionLimitPlugin.remote("config", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: {
		modelOverrides: map(ModelOverride),
	},
});
