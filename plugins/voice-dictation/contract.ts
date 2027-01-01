// Shared contract for voice dictation: upload route, limits, per-person preferences,
// and the remote RPC contract exposing discovered backend models/capabilities and signed upload URLs.

import { arr, bool, method, num, obj, oneOf, opt, Server, str } from "@earendil-works/pi-roam/v1";
import { voiceDictationPlugin } from "./plugin.ts";

/** Authenticated HTTP route on the Pi server that forwards audio to the configured STT server. */
export const TRANSCRIBE_PATH = voiceDictationPlugin.route("transcribe");

/** Base path of the in-browser TinyASR assets (WASM and model proxies). */
export const TINYASR_PATH = voiceDictationPlugin.route("tinyasr");

/** Maximum audio upload size accepted for a single dictation recording (25 MiB). */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

/** Default interval between streamed re-transcriptions of the growing recording (1 s). */
export const DEFAULT_STREAMING_TICK_MS = 1_000;

/** Language hints offered in Settings. */
export const DICTATION_LANGUAGES = [
	"auto",
	"en-US",
	"it-IT",
	"de-DE",
	"fr-FR",
	"es-ES",
	"pt-BR",
	"nl-NL",
	"ja-JP",
	"zh-CN",
] as const;

/** A language code accepted by the dictation preference and server route. */
export type DictationLanguageCode = (typeof DICTATION_LANGUAGES)[number];

/** Whether `value` is one of the supported dictation language codes. */
export function isDictationLanguage(value: string): value is DictationLanguageCode {
	return (DICTATION_LANGUAGES as readonly string[]).includes(value);
}

/** Per-person language preference for voice dictation. */
export const DictationLanguage = voiceDictationPlugin.preference<DictationLanguageCode>("language", {
	version: 1,
	schema: oneOf(...DICTATION_LANGUAGES),
	default: "auto",
});

/** Transcript cleanup modes supported by backends such as Cohere Transcribe 2. */
export const TRANSCRIPT_MODES = ["clean", "verbatim"] as const;

/** A transcript cleanup mode (`clean` strips filler words/stutters; `verbatim` keeps them). */
export type TranscriptMode = (typeof TRANSCRIPT_MODES)[number];

/** Whether `value` is a supported transcript mode. */
export function isTranscriptMode(value: string): value is TranscriptMode {
	return (TRANSCRIPT_MODES as readonly string[]).includes(value);
}

/** Per-person transcript mode preference (defaults to `clean` when supported by the model). */
export const DictationTranscriptMode = voiceDictationPlugin.preference<TranscriptMode>("transcript-mode", {
	version: 1,
	schema: oneOf(...TRANSCRIPT_MODES),
	default: "clean",
});

/** Sentinel value meaning "use the server's configured or default model". */
export const DEFAULT_MODEL_CHOICE = "default";

/** Per-person model choice preference (`"default"` or a model id discovered from the backend). */
export const DictationModel = voiceDictationPlugin.preference<string>("model", {
	version: 1,
	schema: str({ min: 1, max: 200 }),
	default: DEFAULT_MODEL_CHOICE,
});

/** One transcription model discovered from the configured STT server. */
export const DictationModelInfo = obj({
	id: str({ min: 1 }),
	supportsTranscriptMode: bool(),
});

/**
 * RPC contract used by the composer and Settings to inspect discovered backend models/capabilities
 * and obtain single-use signed URLs for uploading audio to `POST /x/rock3r.voice-dictation/transcribe`.
 */
export const Dictation = voiceDictationPlugin.remote("dictation", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: {
		configured: bool(),
		defaultModel: str(),
		models: arr(DictationModelInfo),
		/** Whether dictation streams text while the person speaks (backend and config permitting). */
		streaming: bool(),
		/** Interval between streamed re-transcriptions of the growing recording, in milliseconds. */
		streamingTickMs: num({ min: 500, max: 10_000 }),
	},
	methods: {
		transcribeUrl: method(
			obj({
				language: opt(oneOf(...DICTATION_LANGUAGES)),
				mode: opt(oneOf(...TRANSCRIPT_MODES)),
				model: opt(str({ min: 1, max: 200 })),
			}),
			obj({ url: str() }),
		),
	},
});
