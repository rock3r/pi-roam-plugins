// Configuration file declaration and parser for `rock3r.retry-policy.json` (jsonc).
// Works out of the box with aggressive defaults aimed at transient Gemini 503 high-demand spikes.

import { map, unknown } from "@earendil-works/pi-roam/v1";
import {
	type ConfigEntryReport,
	type ConfigState,
	defineConfigFile,
	type LayerRead,
} from "@earendil-works/pi-roam/v1/server";
import { retryPolicyPlugin } from "./plugin.ts";

/** Reporter id for `rock3r.retry-policy.json` generations. */
export const CONFIG_REPORTER = retryPolicyPlugin.id("config");

/** Durable generation retry defaults (aggressive: ~5 min of backoff across transient errors). */
export const DEFAULT_RETRY = {
	enabled: true,
	maxRetries: 10,
	baseDelayMs: 2_000,
	maxAgentDelayMs: 30_000,
} as const;

/** Provider-request retry defaults (pi-ai retries 408/409/429/5xx inside one attempt with 0.5-8s backoff). */
export const DEFAULT_STREAM = {
	maxRetries: 6,
	maxRetryDelayMs: 60_000,
} as const;

/** The Pi's and device policy's `rock3r.retry-policy.json` config file. */
export const RetryPolicyFile = defineConfigFile({
	name: "rock3r.retry-policy.json",
	format: "jsonc",
	schema: map(unknown()),
	display: {
		"/enabled": "present",
		"/maxRetries": "present",
		"/baseDelayMs": "present",
		"/maxAgentDelayMs": "present",
		"/providerMaxRetries": "present",
		"/providerMaxRetryDelayMs": "present",
	},
	reporters: [CONFIG_REPORTER],
});

/** Resolved retry policy values. */
export type ResolvedRetryConfig = {
	readonly retry: {
		readonly enabled: boolean;
		readonly maxRetries: number;
		readonly baseDelayMs: number;
		readonly maxAgentDelayMs: number;
	};
	readonly stream: {
		readonly maxRetries: number;
		readonly maxRetryDelayMs: number;
	};
};

type RawLayer = LayerRead<Record<string, unknown>>;
export type RetryConfigState = ConfigState<Record<string, unknown>, Record<string, unknown>>;

type PartialLayer = {
	readonly enabled?: boolean;
	readonly maxRetries?: number;
	readonly baseDelayMs?: number;
	readonly maxAgentDelayMs?: number;
	readonly providerMaxRetries?: number;
	readonly providerMaxRetryDelayMs?: number;
	readonly problems: readonly { readonly at: string; readonly text: string }[];
};

const KNOWN_KEYS = new Set([
	"enabled",
	"maxRetries",
	"baseDelayMs",
	"maxAgentDelayMs",
	"providerMaxRetries",
	"providerMaxRetryDelayMs",
]);

function parseRawObject(raw: Readonly<Record<string, unknown>>): PartialLayer {
	const problems: { readonly at: string; readonly text: string }[] = [];
	let enabled: boolean | undefined;

	for (const key of Object.keys(raw)) {
		if (!KNOWN_KEYS.has(key)) problems.push({ at: `/${key}`, text: "unknown setting" });
	}

	const intField = (rawValue: unknown, key: string, min: number, max: number): number | undefined => {
		if (rawValue === undefined) return undefined;
		if (typeof rawValue !== "number" || !Number.isFinite(rawValue) || rawValue < min || rawValue > max) {
			problems.push({ at: `/${key}`, text: `must be a number between ${min} and ${max}` });
			return undefined;
		}
		return Math.floor(rawValue);
	};

	if (raw.enabled !== undefined) {
		if (typeof raw.enabled !== "boolean") problems.push({ at: "/enabled", text: "must be a boolean" });
		else enabled = raw.enabled;
	}
	const maxRetries = intField(raw.maxRetries, "maxRetries", 0, 100);
	const baseDelayMs = intField(raw.baseDelayMs, "baseDelayMs", 0, 600_000);
	const maxAgentDelayMs = intField(raw.maxAgentDelayMs, "maxAgentDelayMs", 0, 600_000);
	const providerMaxRetries = intField(raw.providerMaxRetries, "providerMaxRetries", 0, 50);
	const providerMaxRetryDelayMs = intField(raw.providerMaxRetryDelayMs, "providerMaxRetryDelayMs", 0, 600_000);

	return {
		...(enabled === undefined ? {} : { enabled }),
		...(maxRetries === undefined ? {} : { maxRetries }),
		...(baseDelayMs === undefined ? {} : { baseDelayMs }),
		...(maxAgentDelayMs === undefined ? {} : { maxAgentDelayMs }),
		...(providerMaxRetries === undefined ? {} : { providerMaxRetries }),
		...(providerMaxRetryDelayMs === undefined ? {} : { providerMaxRetryDelayMs }),
		problems,
	};
}

function parseLayer(layer: RawLayer): PartialLayer {
	switch (layer.kind) {
		case "read":
			return parseRawObject(layer.value);
		case "absent":
			return { problems: [] };
		case "unreadable":
			return layer.held === undefined ? { problems: [] } : parseRawObject(layer.held);
	}
}

/** Resolves effective retry settings across `pi` and `admin` layers (admin overrides pi) with defaults. */
export function evaluateRetryConfig(state: RetryConfigState): {
	readonly config: ResolvedRetryConfig;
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
		config: {
			retry: {
				enabled: admin.enabled ?? pi.enabled ?? DEFAULT_RETRY.enabled,
				maxRetries: admin.maxRetries ?? pi.maxRetries ?? DEFAULT_RETRY.maxRetries,
				baseDelayMs: admin.baseDelayMs ?? pi.baseDelayMs ?? DEFAULT_RETRY.baseDelayMs,
				maxAgentDelayMs: admin.maxAgentDelayMs ?? pi.maxAgentDelayMs ?? DEFAULT_RETRY.maxAgentDelayMs,
			},
			stream: {
				maxRetries: admin.providerMaxRetries ?? pi.providerMaxRetries ?? DEFAULT_STREAM.maxRetries,
				maxRetryDelayMs:
					admin.providerMaxRetryDelayMs ?? pi.providerMaxRetryDelayMs ?? DEFAULT_STREAM.maxRetryDelayMs,
			},
		},
		entries,
	};
}
