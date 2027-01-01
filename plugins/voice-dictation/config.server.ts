// Configuration file declaration and parser for `rock3r.voice-dictation.json` (jsonc).
// Values are never echoed in config reports or logs so credentials and internal URLs never leak.

import { map, unknown } from "@earendil-works/pi-roam/v1";
import {
	type ConfigEntryReport,
	type ConfigState,
	defineConfigFile,
	type LayerRead,
} from "@earendil-works/pi-roam/v1/server";
import { DEFAULT_STREAMING_TICK_MS } from "./contract.ts";
import { voiceDictationPlugin } from "./plugin.ts";

/** Reporter id for `rock3r.voice-dictation.json` generations. */
export const CONFIG_REPORTER = voiceDictationPlugin.id("config");

/** Default timeout for a single upstream STT request (60 s). */
export const DEFAULT_TIMEOUT_MS = 60_000;

/** Supported upstream HTTP transcription protocols. */
export type TranscriptionProtocol = "openai" | "raw";

/** The Pi's and device policy's `rock3r.voice-dictation.json` config file. */
export const VoiceDictationFile = defineConfigFile({
	name: "rock3r.voice-dictation.json",
	format: "jsonc",
	schema: map(unknown()),
	display: {
		"/endpoint": "present",
		"/protocol": "present",
		"/model": "present",
		"/token": "present",
		"/timeoutMs": "present",
		"/transcriptModeParam": "present",
		"/streaming": "present",
		"/streamingTickMs": "present",
	},
	reporters: [CONFIG_REPORTER],
});

/** Validated runtime configuration for forwarding audio to the transcription backend. */
export type ResolvedDictationConfig = {
	readonly endpoint: string;
	readonly protocol: TranscriptionProtocol;
	readonly model?: string;
	readonly token?: string;
	readonly timeoutMs: number;
	/** Whether to forward the user's `transcript_mode` (`clean` / `verbatim`) parameter upstream. */
	readonly transcriptModeParam: boolean;
	/** Whether dictation streams text while the person speaks (repeated re-transcription). */
	readonly streaming: boolean;
	/** Interval between streamed re-transcriptions of the growing recording, in milliseconds. */
	readonly streamingTickMs: number;
};

type RawLayer = LayerRead<Record<string, unknown>>;
export type DictationConfigState = ConfigState<Record<string, unknown>, Record<string, unknown>>;

type ParsedLayer = {
	readonly endpoint?: string;
	readonly protocol?: TranscriptionProtocol;
	readonly model?: string;
	readonly token?: string;
	readonly timeoutMs?: number;
	readonly transcriptModeParam?: boolean;
	readonly streaming?: boolean;
	readonly streamingTickMs?: number;
	readonly problems: readonly { readonly at: string; readonly text: string }[];
};

const KNOWN_KEYS = new Set([
	"endpoint",
	"protocol",
	"model",
	"token",
	"timeoutMs",
	"transcriptModeParam",
	"streaming",
	"streamingTickMs",
]);

/** Resolves a `$ENV_VAR` reference or returns a trimmed literal token. */
function resolveTokenValue(raw: string, env: Readonly<Record<string, string | undefined>>): string | undefined {
	const trimmed = raw.trim();
	if (trimmed === "") return undefined;
	if (trimmed.startsWith("$") && /^\$[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) {
		const envValue = env[trimmed.slice(1)]?.trim();
		return envValue === "" ? undefined : envValue;
	}
	return trimmed;
}

/** Validates one layer's raw object, returning parsed fields and value-free problems. */
function parseRawObject(
	raw: Readonly<Record<string, unknown>>,
	env: Readonly<Record<string, string | undefined>>,
): ParsedLayer {
	const problems: { readonly at: string; readonly text: string }[] = [];
	let endpoint: string | undefined;
	let protocol: TranscriptionProtocol | undefined;
	let model: string | undefined;
	let token: string | undefined;
	let timeoutMs: number | undefined;
	let transcriptModeParam: boolean | undefined;
	let streaming: boolean | undefined;
	let streamingTickMs: number | undefined;

	for (const key of Object.keys(raw)) {
		if (!KNOWN_KEYS.has(key)) {
			problems.push({ at: `/${key}`, text: "unknown setting" });
		}
	}

	if (raw.endpoint !== undefined) {
		if (typeof raw.endpoint !== "string") {
			problems.push({ at: "/endpoint", text: "must be a URL string" });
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
				problems.push({ at: "/endpoint", text: "must be a valid http or https URL" });
			}
		}
	}

	if (raw.protocol !== undefined) {
		if (raw.protocol === "openai" || raw.protocol === "raw") {
			protocol = raw.protocol;
		} else {
			problems.push({ at: "/protocol", text: 'must be "openai" or "raw"' });
		}
	}

	if (raw.model !== undefined) {
		if (typeof raw.model !== "string" || raw.model.trim() === "") {
			problems.push({ at: "/model", text: "must be a non-empty string" });
		} else {
			model = raw.model.trim();
		}
	}

	if (raw.token !== undefined) {
		if (typeof raw.token !== "string") {
			problems.push({ at: "/token", text: "must be a non-empty string or $ENV_VAR" });
		} else {
			const resolved = resolveTokenValue(raw.token, env);
			if (resolved === undefined) {
				problems.push({ at: "/token", text: "must be non-empty (or reference a set environment variable)" });
			} else {
				token = resolved;
			}
		}
	}

	if (raw.timeoutMs !== undefined) {
		if (
			typeof raw.timeoutMs !== "number" ||
			!Number.isFinite(raw.timeoutMs) ||
			raw.timeoutMs < 1_000 ||
			raw.timeoutMs > 300_000
		) {
			problems.push({ at: "/timeoutMs", text: "must be a number between 1000 and 300000" });
		} else {
			timeoutMs = Math.floor(raw.timeoutMs);
		}
	}

	if (raw.transcriptModeParam !== undefined) {
		if (typeof raw.transcriptModeParam !== "boolean") {
			problems.push({ at: "/transcriptModeParam", text: "must be a boolean" });
		} else {
			transcriptModeParam = raw.transcriptModeParam;
		}
	}

	if (raw.streaming !== undefined) {
		if (typeof raw.streaming !== "boolean") {
			problems.push({ at: "/streaming", text: "must be a boolean" });
		} else {
			streaming = raw.streaming;
		}
	}

	if (raw.streamingTickMs !== undefined) {
		if (
			typeof raw.streamingTickMs !== "number" ||
			!Number.isFinite(raw.streamingTickMs) ||
			raw.streamingTickMs < 500 ||
			raw.streamingTickMs > 10_000
		) {
			problems.push({ at: "/streamingTickMs", text: "must be a number between 500 and 10000" });
		} else {
			streamingTickMs = Math.floor(raw.streamingTickMs);
		}
	}

	return { endpoint, protocol, model, token, timeoutMs, transcriptModeParam, streaming, streamingTickMs, problems };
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

/**
 * Resolves the effective configuration across `pi` and `admin` layers (admin policy overrides pi) and builds the
 * generation's config report. Returns `undefined` when `endpoint` is not configured.
 */
export function evaluateDictationConfig(
	state: DictationConfigState,
	env: Readonly<Record<string, string | undefined>> = process.env,
): { readonly config: ResolvedDictationConfig | undefined; readonly entries: readonly ConfigEntryReport[] } {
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

	const endpoint = admin.endpoint ?? pi.endpoint;
	const protocol = admin.protocol ?? pi.protocol ?? "openai";
	const model = admin.model ?? pi.model;
	const token = admin.token ?? pi.token;
	const timeoutMs = admin.timeoutMs ?? pi.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const transcriptModeParam = admin.transcriptModeParam ?? pi.transcriptModeParam ?? protocol === "raw";
	const streaming = admin.streaming ?? pi.streaming ?? true;
	const streamingTickMs = admin.streamingTickMs ?? pi.streamingTickMs ?? DEFAULT_STREAMING_TICK_MS;

	const config =
		endpoint !== undefined
			? {
					endpoint,
					protocol,
					...(model === undefined ? {} : { model }),
					...(token === undefined ? {} : { token }),
					timeoutMs,
					transcriptModeParam,
					streaming,
					streamingTickMs,
				}
			: undefined;

	return { config, entries };
}
