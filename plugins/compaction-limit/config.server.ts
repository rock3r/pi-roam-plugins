// Configuration file declaration and parser for `rock3r.compaction-limit.json` (jsonc).
// Keeps provider ids and model lists out of plugin source while hot-reloading edits live.

import { map, unknown } from "@earendil-works/pi-roam/v1";
import {
	type ConfigEntryReport,
	type ConfigState,
	defineConfigFile,
	type LayerRead,
} from "@earendil-works/pi-roam/v1/server";
import {
	type CompactionModelOverrides,
	type ContextWindows,
	compactionLimits,
	DEFAULT_COMPACTION_LIMIT,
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
		"/windows": "present",
	},
	reporters: [CONFIG_REPORTER],
});

type RawLayer = LayerRead<Record<string, unknown>>;
export type CompactionConfigState = ConfigState<Record<string, unknown>, Record<string, unknown>>;

type ParsedLayer = {
	readonly limit?: number;
	readonly windows?: ContextWindows;
	readonly problems: readonly { readonly at: string; readonly text: string }[];
};

const KNOWN_KEYS = new Set(["limit", "windows"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseRawObject(raw: Readonly<Record<string, unknown>>): ParsedLayer {
	const problems: { readonly at: string; readonly text: string }[] = [];
	let limit: number | undefined;
	let windows: Record<string, Record<string, number>> | undefined;

	for (const key of Object.keys(raw)) {
		if (!KNOWN_KEYS.has(key)) {
			problems.push({ at: `/${key}`, text: "unknown setting" });
		}
	}

	if (raw.limit !== undefined) {
		if (typeof raw.limit !== "number" || !Number.isFinite(raw.limit) || raw.limit < 1_000) {
			problems.push({ at: "/limit", text: "must be a number >= 1000" });
		} else {
			limit = Math.floor(raw.limit);
		}
	}

	if (raw.windows !== undefined) {
		if (!isPlainObject(raw.windows)) {
			problems.push({ at: "/windows", text: "must be an object mapping provider ids to model context windows" });
		} else {
			windows = {};
			for (const [provider, models] of Object.entries(raw.windows)) {
				if (!isPlainObject(models)) {
					problems.push({ at: "/windows", text: "each provider entry must map model ids to token counts" });
					continue;
				}
				const parsedModels: Record<string, number> = {};
				for (const [model, tokens] of Object.entries(models)) {
					if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens < 1_000) {
						problems.push({ at: "/windows", text: "context window sizes must be numbers >= 1000" });
						continue;
					}
					parsedModels[model] = Math.floor(tokens);
				}
				if (Object.keys(parsedModels).length > 0) {
					windows[provider] = parsedModels;
				}
			}
		}
	}

	return { limit, windows, problems };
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

/** Resolves effective `modelOverrides` across `pi` and `admin` layers and builds the generation report. */
export function evaluateCompactionConfig(state: CompactionConfigState): {
	readonly modelOverrides: CompactionModelOverrides;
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

	const limit = admin.limit ?? pi.limit ?? DEFAULT_COMPACTION_LIMIT;
	const mergedWindows: Record<string, Record<string, number>> = {};
	for (const source of [pi.windows, admin.windows]) {
		if (source === undefined) continue;
		for (const [provider, models] of Object.entries(source)) {
			mergedWindows[provider] = { ...mergedWindows[provider], ...models };
		}
	}

	return {
		modelOverrides: compactionLimits(limit, mergedWindows).modelOverrides,
		entries,
	};
}
