// Optional configuration file `rock3r.web-search.json` (jsonc).
// Works out of the box with zero configuration using Bing RSS; optionally configure SearXNG, Brave, or Tavily.

import { map, unknown } from "@earendil-works/pi-roam/v1";
import {
	type ConfigEntryReport,
	type ConfigState,
	defineConfigFile,
	type LayerRead,
} from "@earendil-works/pi-roam/v1/server";
import { webSearchPlugin } from "./plugin.ts";

/** Reporter id for `rock3r.web-search.json` generations. */
export const CONFIG_REPORTER = webSearchPlugin.id("config");

/** Default upstream timeout (15 s). */
export const DEFAULT_TIMEOUT_MS = 15_000;

export type SearchProviderKind = "bing" | "searxng" | "brave" | "tavily";

export const WebSearchFile = defineConfigFile({
	name: "rock3r.web-search.json",
	format: "jsonc",
	schema: map(unknown()),
	display: {
		"/provider": "present",
		"/endpoint": "present",
		"/apiKey": "present",
		"/timeoutMs": "present",
	},
	reporters: [CONFIG_REPORTER],
});

export type ResolvedWebSearchConfig = {
	readonly provider: SearchProviderKind;
	readonly endpoint?: string;
	readonly apiKey?: string;
	readonly timeoutMs: number;
};

type RawLayer = LayerRead<Record<string, unknown>>;
export type WebSearchConfigState = ConfigState<Record<string, unknown>, Record<string, unknown>>;

type ParsedLayer = {
	readonly provider?: SearchProviderKind;
	readonly endpoint?: string;
	readonly apiKey?: string;
	readonly timeoutMs?: number;
	readonly problems: readonly { readonly at: string; readonly text: string }[];
};

const KNOWN_KEYS = new Set(["provider", "endpoint", "apiKey", "timeoutMs"]);
const PROVIDERS = new Set<SearchProviderKind>(["bing", "searxng", "brave", "tavily"]);

function resolveSecretValue(raw: string, env: Readonly<Record<string, string | undefined>>): string | undefined {
	const trimmed = raw.trim();
	if (trimmed === "") return undefined;
	if (trimmed.startsWith("$") && /^\$[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) {
		const envValue = env[trimmed.slice(1)]?.trim();
		return envValue === "" ? undefined : envValue;
	}
	return trimmed;
}

function parseRawObject(
	raw: Readonly<Record<string, unknown>>,
	env: Readonly<Record<string, string | undefined>>,
): ParsedLayer {
	const problems: { readonly at: string; readonly text: string }[] = [];
	let provider: SearchProviderKind | undefined;
	let endpoint: string | undefined;
	let apiKey: string | undefined;
	let timeoutMs: number | undefined;

	for (const key of Object.keys(raw)) {
		if (!KNOWN_KEYS.has(key)) problems.push({ at: `/${key}`, text: "unknown setting" });
	}

	if (raw.provider !== undefined) {
		if (typeof raw.provider === "string" && PROVIDERS.has(raw.provider as SearchProviderKind)) {
			provider = raw.provider as SearchProviderKind;
		} else {
			problems.push({ at: "/provider", text: 'must be "bing", "searxng", "brave", or "tavily"' });
		}
	}

	if (raw.endpoint !== undefined) {
		if (typeof raw.endpoint !== "string") {
			problems.push({ at: "/endpoint", text: "must be an http or https URL string" });
		} else {
			const trimmed = raw.endpoint.trim().replace(/\/+$/, "");
			try {
				const parsed = new URL(trimmed);
				if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
					problems.push({ at: "/endpoint", text: "must use http or https" });
				} else {
					endpoint = trimmed;
				}
			} catch {
				problems.push({ at: "/endpoint", text: "must be a valid URL" });
			}
		}
	}

	if (raw.apiKey !== undefined) {
		if (typeof raw.apiKey !== "string") {
			problems.push({ at: "/apiKey", text: "must be a non-empty string or $ENV_VAR" });
		} else {
			const resolved = resolveSecretValue(raw.apiKey, env);
			if (resolved === undefined) {
				problems.push({ at: "/apiKey", text: "must be non-empty (or reference a set environment variable)" });
			} else {
				apiKey = resolved;
			}
		}
	}

	if (raw.timeoutMs !== undefined) {
		if (
			typeof raw.timeoutMs !== "number" ||
			!Number.isFinite(raw.timeoutMs) ||
			raw.timeoutMs < 1_000 ||
			raw.timeoutMs > 60_000
		) {
			problems.push({ at: "/timeoutMs", text: "must be a number between 1000 and 60000" });
		} else {
			timeoutMs = Math.floor(raw.timeoutMs);
		}
	}

	return { provider, endpoint, apiKey, timeoutMs, problems };
}

function parseLayer(layer: RawLayer, env: Readonly<Record<string, string | undefined>>): ParsedLayer {
	switch (layer.kind) {
		case "read":
			return parseRawObject(layer.value, env);
		case "absent":
			return { problems: [] };
		case "unreadable":
			return layer.held === undefined ? { problems: [] } : parseRawObject(layer.held, env);
	}
}

export function evaluateWebSearchConfig(
	state: WebSearchConfigState,
	env: Readonly<Record<string, string | undefined>> = process.env,
): { readonly config: ResolvedWebSearchConfig; readonly entries: readonly ConfigEntryReport[] } {
	const pi = parseLayer(state.layers.pi, env);
	const admin = parseLayer(state.layers.admin, env);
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

	const provider = admin.provider ?? pi.provider ?? "bing";
	const endpoint = admin.endpoint ?? pi.endpoint;
	const apiKey = admin.apiKey ?? pi.apiKey;
	const timeoutMs = admin.timeoutMs ?? pi.timeoutMs ?? DEFAULT_TIMEOUT_MS;

	return {
		config: {
			provider,
			...(endpoint === undefined ? {} : { endpoint }),
			...(apiKey === undefined ? {} : { apiKey }),
			timeoutMs,
		},
		entries,
	};
}
