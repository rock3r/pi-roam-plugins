// User-facing strings for the voice dictation plugin.

import type { DictationLanguageCode, TranscriptMode } from "./contract.ts";
import { voiceDictationPlugin } from "./plugin.ts";

const TRANSCRIPT_MODE_LABELS: Readonly<Record<TranscriptMode, string>> = {
	clean: "Clean (strip fillers)",
	verbatim: "Verbatim",
};

const LANGUAGE_LABELS: Readonly<Record<DictationLanguageCode, string>> = {
	auto: "Auto-detect",
	"en-US": "English (US)",
	"it-IT": "Italiano",
	"de-DE": "Deutsch",
	"fr-FR": "Français",
	"es-ES": "Español",
	"pt-BR": "Português (BR)",
	"nl-NL": "Nederlands",
	"ja-JP": "日本語",
	"zh-CN": "中文",
};

export const messages = voiceDictationPlugin.messages({
	en: {
		startDictation: "Start dictation",
		stopDictation: "Stop and transcribe",
		cancelDictation: "Cancel dictation",
		transcribing: "Transcribing…",
		commandTitle: "Toggle voice dictation",
		preferenceGroup: "Voice dictation",
		languageTitle: "Dictation language",
		languageDescription: "Language hint sent to the speech-to-text server.",
		languageOption: (code: DictationLanguageCode) => LANGUAGE_LABELS[code],
		modelTitle: "Transcription model",
		modelDescription: "Model used by the configured speech-to-text server.",
		modelDefault: (name: string) => (name === "" ? "Server default" : `Server default (${name})`),
		transcriptModeTitle: "Transcript style",
		transcriptModeDescription: "Clean removes filler words and repetitions on models that support transcript_mode.",
		transcriptModeOption: (mode: TranscriptMode) => TRANSCRIPT_MODE_LABELS[mode],
		errorInsecure: "Microphone access requires HTTPS or localhost.",
		errorUnsupported: "This browser does not support audio recording.",
		errorPermission: "Microphone permission was denied.",
		errorNoMic: "No microphone was found.",
		errorNotConfigured: "Voice dictation is not configured on this Pi.",
		errorUnreachable: "Could not reach the transcription server.",
		errorAuth: "Transcription server rejected the configured token.",
		errorFailed: "Transcription failed. Try again.",
		useLocalModel: "Use the on-device model this once",
		errorEmpty: "No speech detected.",
		errorRecording: "Recording failed. Check microphone permissions.",
		errorLocalDownload: "Could not download the on-device speech model.",
		errorLocalDecode: "This browser could not decode the recording.",
		errorLocalUnsupported: "No on-device speech model supports this language.",
		errorLocalEngine: "The on-device speech engine could not start.",
		downloadProgress: (percent: number) => `Downloading on-device model… ${percent}%`,
		transcribingLocal: "Transcribing on-device…",
		dismiss: "Dismiss",
	},
});
