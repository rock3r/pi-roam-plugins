// Configuration file declaration and parser for `rock3r.compaction-limit.json` (jsonc).
// The file sets compaction ceilings (default, per model family, exact models); model context windows themselves
// come from the live model catalog, never from a hand-kept list of provider ids.

import { map, unknown } from "@earendil-works/pi-roam/v1";
import {
	type ConfigEntryReport,
	type ConfigState,
	defineConfigFile,
	type LayerRead,
} from "@earendil-works/pi-roam/v1/server";
import {
	type CompactionPolicy,
	DEFAULT_COMPACTION_LIMIT,
	DEFAULT_FAMILY_LIMITS,
	FAMILIES,
	type FamilyLimits,
} from "./limit.ts";
import { compactionLimitPlugin } from "./plugin.ts";

/** Reporter id for `rock3r.compaction-limit.json` generations. */
export const CONFIG_REPORTER = compactionLimitPlugin.id("config");

/** The Pi's and device policy's `rock3r.compaction-limit.json` config file. */
export const CompactionLimitFile = defineConfigFile({
	name: "rock3r.compaction-limit.json",
	format: "jsonc",
	schema: map(unknown()),
	display: {
		"/limit": "present",
		"/families": "present",
		"/models": "present",
	},
	reporters: [CONFIG_REPORTER],
});

type RawLayer = LayerRead<Record<string, unknown>>;
export type CompactionConfigState = ConfigState<Record<string, unknown>, Record<string, unknown>>;

type ParsedLayer = {
	readonly limit?: number;
	readonly families?: Partial<FamilyLimits>;
	readonly models?: Readonly<Record<string, number>>;
	readonly problems: readonly { readonly at: string; readonly text: string }[];
};

const KNOWN_KEYS = new Set(["limit", "families", "models"]);
const FAMILY_KEYS = new Set<string>(FAMILIES);

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isTokenCount(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 1_000;
}

function parseRawObject(raw: Readonly<Record<string, unknown>>): ParsedLayer {
	const problems: { readonly at: string; readonly text: string }[] = [];
	let limit: number | undefined;
	let families: Partial<Record<keyof FamilyLimits, number>> | undefined;
	let models: Record<string, number> | undefined;

	for (const key of Object.keys(raw)) {
		if (KNOWN_KEYS.has(key)) continue;
		if (key === "windows") {
			problems.push({
				at: "/windows",
				text: "no longer used: model context windows come from the model catalog; use limit, families or models",
			});
		} else {
			problems.push({ at: `/${key}`, text: "unknown setting" });
		}
	}

	if (raw.limit !== undefined) {
		if (!isTokenCount(raw.limit)) {
			problems.push({ at: "/limit", text: "must be a number >= 1000" });
		} else {
			limit = Math.floor(raw.limit);
		}
	}

	if (raw.families !== undefined) {
		if (!isPlainObject(raw.families)) {
			problems.push({
				at: "/families",
				text: "must be an object mapping anthropic, gemini and openai to token counts",
			});
		} else {
			families = {};
			for (const [family, tokens] of Object.entries(raw.families)) {
				if (!FAMILY_KEYS.has(family)) {
					problems.push({ at: "/families", text: "unknown family: expected anthropic, gemini or openai" });
					continue;
				}
				if (!isTokenCount(tokens)) {
					problems.push({ at: `/families/${family}`, text: "must be a number >= 1000" });
					continue;
				}
				families[family as keyof FamilyLimits] = Math.floor(tokens);
			}
		}
	}

	if (raw.models !== undefined) {
		if (!isPlainObject(raw.models)) {
			problems.push({
				at: "/models",
				text: 'must be an object mapping "<provider>/<model>" to a token count >= 1000',
			});
		} else {
			models = {};
			for (const [key, tokens] of Object.entries(raw.models)) {
				const slash = key.indexOf("/");
				const validKey = slash > 0 && slash < key.length - 1 && key.indexOf("/", slash + 1) === -1;
				if (!validKey || !isTokenCount(tokens)) {
					problems.push({
						at: "/models",
						text: 'each entry must map "<provider>/<model>" to a number >= 1000',
					});
					continue;
				}
				models[key] = Math.floor(tokens);
			}
		}
	}

	return { limit, families, models, problems };
}

function parseLayer(layer: RawLayer): ParsedLayer {
	switch (layer.kind) {
		case "read":
			return parseRawObject(layer.value);
		case "absent":
			return { problems: [] };
		case "unreadable":
			return layer.held === undefined ? { problems: [] } : parseRawObject(layer.held);
	}
}

/** Resolves the effective compaction policy across the `pi` and `admin` layers and builds the generation report. */
export function evaluateCompactionConfig(state: CompactionConfigState): {
	readonly policy: CompactionPolicy;
	readonly entries: readonly ConfigEntryReport[];
} {
	const pi = parseLayer(state.layers.pi);
	const admin = parseLayer(state.layers.admin);
	const entries: ConfigEntryReport[] = [];

	for (const [layerName, parsed, raw] of [
		["admin", admin, state.layers.admin],
		["pi", pi, state.layers.pi],
	] as const) {
		for (const problem of parsed.problems) {
			entries.push({ at: problem.at, layer: layerName, status: "not-applied", text: problem.text });
		}
		if (raw.kind === "unreadable" && raw.held !== undefined) {
			entries.push({ at: "/", layer: layerName, status: "held", text: "last good configuration applies" });
		}
	}

	return {
		policy: {
			limit: admin.limit ?? pi.limit ?? DEFAULT_COMPACTION_LIMIT,
			families: {
				...DEFAULT_FAMILY_LIMITS,
				...pi.families,
				...admin.families,
			},
			models: {
				...pi.models,
				...admin.models,
			},
		},
		entries,
	};
}
