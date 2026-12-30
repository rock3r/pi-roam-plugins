// Shared contract for voice dictation: the upload route path, limits, per-person language preference,
// and the remote RPC contract used to mint single-use upload URLs.

import { method, obj, oneOf, opt, Server, str } from "@earendil-works/pi-roam/v1";
import { voiceDictationPlugin } from "./plugin.ts";

/** Authenticated HTTP route on the Pi server that forwards audio to the configured STT server. */
export const TRANSCRIBE_PATH = voiceDictationPlugin.route("transcribe");

/** Maximum audio upload size accepted for a single dictation recording (25 MiB). */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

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

/** Per-person transcript mode preference (defaults to `clean`). */
export const DictationTranscriptMode = voiceDictationPlugin.preference<TranscriptMode>("transcript-mode", {
	version: 1,
	schema: oneOf(...TRANSCRIPT_MODES),
	default: "clean",
});

/**
 * RPC contract used by the composer button to obtain a single-use signed URL for uploading audio to
 * `POST /x/rock3r.voice-dictation/transcribe`.
 */
export const Dictation = voiceDictationPlugin.remote("dictation", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	methods: {
		transcribeUrl: method(
			obj({
				language: opt(oneOf(...DICTATION_LANGUAGES)),
				mode: opt(oneOf(...TRANSCRIPT_MODES)),
			}),
			obj({ url: str() }),
		),
	},
});
