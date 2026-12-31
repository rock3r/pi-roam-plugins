// Remote contract carrying the resolved compaction ceilings from the server's config file to session workers and pages.

import { int, map, obj, Server } from "@earendil-works/pi-roam/v1";
import { compactionLimitPlugin } from "./plugin.ts";

/** Resolved ceilings: the default, one per model family, and exact `<provider>/<model>` overrides. */
export const CompactionPolicySchema = obj({
	limit: int({ min: 1 }),
	families: obj({
		anthropic: int({ min: 1 }),
		gemini: int({ min: 1 }),
		openai: int({ min: 1 }),
	}),
	models: map(int({ min: 1 })),
});

/** Live compaction ceilings served by the server facet to workers and pages. */
export const CompactionLimitConfig = compactionLimitPlugin.remote("config", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	state: {
		policy: CompactionPolicySchema,
	},
});
