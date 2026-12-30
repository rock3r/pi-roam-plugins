// Configuration file declaration and parser for `rock3r.pi-provider-bridge.json` (jsonc).
// Lists Pi coding-agent provider extension modules to bridge into Pi Roam.

import { map, unknown } from "@earendil-works/pi-roam/v1";
import {
	type ConfigEntryReport,
	type ConfigState,
	defineConfigFile,
	type LayerRead,
} from "@earendil-works/pi-roam/v1/server";
import type { ExtensionEntry } from "./extensions.ts";
import { piProviderBridgePlugin } from "./plugin.ts";

/** Reporter id for `rock3r.pi-provider-bridge.json` generations. */
export const CONFIG_REPORTER = piProviderBridgePlugin.id("config");

/** The Pi's and device policy's `rock3r.pi-provider-bridge.json` config file. */
export const BridgeConfigFile = defineConfigFile({
	name: "rock3r.pi-provider-bridge.json",
	format: "jsonc",
	schema: map(unknown()),
	display: {
		"/extensions": "present",
	},
	reporters: [CONFIG_REPORTER],
});

type RawLayer = LayerRead<Record<string, unknown>>;
export type BridgeConfigState = ConfigState<Record<string, unknown>, Record<string, unknown>>;

type ParsedLayer = {
	readonly extensions: readonly ExtensionEntry[];
	readonly problems: readonly { readonly at: string; readonly text: string }[];
};

const KNOWN_KEYS = new Set(["extensions"]);
const KNOWN_ENTRY_KEYS = new Set(["module", "provider", "name", "deviceCode"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseRawObject(raw: Readonly<Record<string, unknown>>): ParsedLayer {
	const problems: { readonly at: string; readonly text: string }[] = [];
	const extensions: ExtensionEntry[] = [];

	for (const key of Object.keys(raw)) {
		if (!KNOWN_KEYS.has(key)) {
			problems.push({ at: `/${key}`, text: "unknown setting" });
		}
	}

	if (raw.extensions === undefined) {
		return { extensions, problems };
	}
	if (!Array.isArray(raw.extensions)) {
		problems.push({ at: "/extensions", text: "must be an array of extension entries" });
		return { extensions, problems };
	}

	for (let i = 0; i < raw.extensions.length; i += 1) {
		const item = raw.extensions[i];
		const at = `/extensions/${i}`;
		if (!isPlainObject(item)) {
			problems.push({ at, text: "extension entry must be an object" });
			continue;
		}
		for (const key of Object.keys(item)) {
			if (!KNOWN_ENTRY_KEYS.has(key)) {
				problems.push({ at: `${at}/${key}`, text: "unknown entry setting" });
			}
		}
		if (typeof item.module !== "string" || item.module.trim() === "") {
			problems.push({ at: `${at}/module`, text: "must be a non-empty module path or specifier" });
			continue;
		}
		let provider: string | undefined;
		if (item.provider !== undefined) {
			if (typeof item.provider !== "string" || item.provider.trim() === "") {
				problems.push({ at: `${at}/provider`, text: "must be a non-empty string" });
				continue;
			}
			provider = item.provider.trim();
		}
		let name: string | undefined;
		if (item.name !== undefined) {
			if (typeof item.name !== "string" || item.name.trim() === "") {
				problems.push({ at: `${at}/name`, text: "must be a non-empty string" });
				continue;
			}
			name = item.name.trim();
		}
		let deviceCode = true;
		if (item.deviceCode !== undefined) {
			if (typeof item.deviceCode !== "boolean") {
				problems.push({ at: `${at}/deviceCode`, text: "must be a boolean" });
				continue;
			}
			deviceCode = item.deviceCode;
		}
		extensions.push({
			module: item.module.trim(),
			...(provider === undefined ? {} : { provider }),
			...(name === undefined ? {} : { name }),
			deviceCode,
		});
	}

	return { extensions, problems };
}

function parseLayer(layer: RawLayer): ParsedLayer {
	switch (layer.kind) {
		case "read":
			return parseRawObject(layer.value);
		case "absent":
			return { extensions: [], problems: [] };
		case "unreadable":
			return layer.held === undefined ? { extensions: [], problems: [] } : parseRawObject(layer.held);
	}
}

/** Resolves configured extension entries across `pi` and `admin` layers and builds the generation report. */
export function evaluateBridgeConfig(state: BridgeConfigState): {
	readonly extensions: readonly ExtensionEntry[];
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

	// Admin entries take precedence over pi entries if they target the same provider/module.
	return {
		extensions: [...admin.extensions, ...pi.extensions],
		entries,
	};
}
