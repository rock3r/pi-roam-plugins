// Server facet for voice dictation: registers the language preference, watches `rock3r.voice-dictation.json`,
// mints single-use upload URLs via the `Dictation` contract, and serves `POST /x/rock3r.voice-dictation/transcribe`
// to signed-in people, forwarding audio to the configured OpenAI-compatible or raw STT backend.

import { type Ctx, contribute, defineFacet, forbidden, reportError } from "@earendil-works/pi-roam/v1";
import { ConfigFiles, configFile, Http, type HttpRequest, type HttpResponse } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import {
	CONFIG_REPORTER,
	evaluateDictationConfig,
	type ResolvedDictationConfig,
	VoiceDictationFile,
} from "./config.server.ts";
import {
	Dictation,
	DictationLanguage,
	type DictationLanguageCode,
	DictationTranscriptMode,
	isDictationLanguage,
	isTranscriptMode,
	MAX_AUDIO_BYTES,
	TRANSCRIBE_PATH,
	type TranscriptMode,
} from "./contract.ts";
import { voiceDictationPlugin } from "./plugin.ts";

/** Sanitizes the incoming Content-Type header to a safe `audio/*` MIME string. */
export function sanitizeAudioContentType(header: string | null): string {
	if (header === null) return "audio/webm";
	const cleaned = header.trim();
	if (/^audio\/[a-z0-9.+-]+(?:\s*;\s*codecs=[a-z0-9.,\s-]+)?$/i.test(cleaned)) {
		return cleaned;
	}
	return "audio/webm";
}

/** Filename extension matching `contentType` for multipart uploads. */
export function filenameForAudioContentType(contentType: string): string {
	const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
	switch (mime) {
		case "audio/wav":
		case "audio/wave":
		case "audio/x-wav":
			return "dictation.wav";
		case "audio/mp4":
		case "audio/m4a":
		case "audio/x-m4a":
		case "audio/aac":
			return "dictation.m4a";
		case "audio/ogg":
		case "audio/opus":
			return "dictation.ogg";
		case "audio/mpeg":
		case "audio/mp3":
			return "dictation.mp3";
		case "audio/flac":
			return "dictation.flac";
		default:
			return "dictation.webm";
	}
}

/** Collects a request's audio chunks up to `MAX_AUDIO_BYTES`. */
async function readAudioBytes(request: HttpRequest): Promise<Buffer> {
	const chunks: Uint8Array[] = [];
	let total = 0;
	for await (const chunk of request.body(MAX_AUDIO_BYTES)) {
		chunks.push(chunk);
		total += chunk.byteLength;
	}
	return Buffer.concat(chunks, total);
}

/** Builds the upstream fetch URL and RequestInit for the configured protocol. */
function buildUpstreamRequest(
	config: ResolvedDictationConfig,
	audio: Buffer,
	contentType: string,
	language: DictationLanguageCode,
	mode: TranscriptMode,
	signal: AbortSignal | undefined,
): { readonly url: string; readonly init: RequestInit } {
	const headers: Record<string, string> = {};
	if (config.token !== undefined) {
		headers.authorization = `Bearer ${config.token}`;
	}

	if (config.protocol === "raw") {
		headers["content-type"] = contentType;
		const params = new URLSearchParams({ language });
		if (config.transcriptModeParam) params.set("transcript_mode", mode);
		return {
			url: `${config.endpoint}/v1/transcribe?${params.toString()}`,
			init: {
				method: "POST",
				headers,
				body: new Uint8Array(audio),
				signal,
			},
		};
	}

	// OpenAI-compatible `/v1/audio/transcriptions` multipart upload.
	const form = new FormData();
	const blob = new Blob([new Uint8Array(audio)], { type: contentType });
	form.append("file", blob, filenameForAudioContentType(contentType));
	form.append("model", config.model ?? "whisper-1");
	if (language !== "auto") {
		form.append("language", language);
	}
	if (config.transcriptModeParam) {
		form.append("transcript_mode", mode);
	}
	return {
		url: `${config.endpoint}/v1/audio/transcriptions`,
		init: {
			method: "POST",
			headers,
			body: form,
			signal,
		},
	};
}

/** Builds the `POST /x/rock3r.voice-dictation/transcribe` route handler. */
export function createTranscribeHandler(
	getConfig: () => ResolvedDictationConfig | undefined,
	fetchImpl: typeof fetch = fetch,
): (request: HttpRequest, ctx: Ctx) => Promise<HttpResponse> {
	return async (request, ctx): Promise<HttpResponse> => {
		if (ctx.principal?.kind !== "person") {
			return { kind: "json", status: 403, value: { error: "forbidden" } };
		}

		const config = getConfig();
		if (config === undefined) {
			return { kind: "json", status: 503, value: { error: "not_configured" } };
		}

		const audio = await readAudioBytes(request);
		if (audio.byteLength === 0) {
			return { kind: "json", status: 400, value: { error: "empty_audio" } };
		}

		const requestedLang = request.query.get("language")?.trim() ?? "auto";
		const language: DictationLanguageCode = isDictationLanguage(requestedLang) ? requestedLang : "auto";
		const requestedMode = request.query.get("mode")?.trim() ?? "clean";
		const mode: TranscriptMode = isTranscriptMode(requestedMode) ? requestedMode : "clean";
		const contentType = sanitizeAudioContentType(request.headers.get("content-type"));

		const signals: AbortSignal[] = [AbortSignal.timeout(config.timeoutMs)];
		if (ctx.abortSignal !== undefined) signals.push(ctx.abortSignal);
		const signal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);

		const { url, init } = buildUpstreamRequest(config, audio, contentType, language, mode, signal);

		let upstream: Response;
		try {
			upstream = await fetchImpl(url, init);
		} catch (error) {
			if (ctx.abortSignal?.aborted === true) {
				return { kind: "json", status: 499, value: { error: "aborted" } };
			}
			reportError("rock3r.voice-dictation: upstream transcription request failed", error, ctx);
			return { kind: "json", status: 502, value: { error: "unreachable" } };
		}

		if (upstream.status === 401 || upstream.status === 403) {
			return { kind: "json", status: 502, value: { error: "auth_failed" } };
		}

		if (!upstream.ok) {
			return { kind: "json", status: 502, value: { error: "upstream_error" } };
		}

		let parsed: unknown;
		try {
			parsed = await upstream.json();
		} catch (error) {
			reportError("rock3r.voice-dictation: invalid JSON from transcription server", error, ctx);
			return { kind: "json", status: 502, value: { error: "upstream_error" } };
		}

		const record =
			parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
				? (parsed as Record<string, unknown>)
				: {};
		const rawText =
			typeof record.text === "string" ? record.text : typeof record.transcript === "string" ? record.transcript : "";
		const transcript = rawText.trim();

		return {
			kind: "json",
			value: { transcript },
		};
	};
}

export default defineFacet((host, self) => {
	self.contribute(Preferences, [DictationLanguage, DictationTranscriptMode]);
	self.contribute(ConfigFiles, [VoiceDictationFile]);

	host.serve(Dictation, (_params, principal, own) => {
		if (principal.kind !== "person") {
			throw forbidden("rock3r.voice-dictation: only people can dictate");
		}
		const signIns = own.get(SignIns, {});
		return {
			transcribeUrl: async ({ language, mode }, ctx) => {
				const caller = ctx.principal;
				if (caller?.kind !== "person" || caller.signIn === undefined) {
					throw forbidden("rock3r.voice-dictation: transcription requires a signed-in person");
				}
				const { url } = await signIns.urlToken({ signIn: caller.signIn, path: TRANSCRIBE_PATH }, ctx);
				const lang = language ?? "auto";
				const transcriptMode = mode ?? "clean";
				const separator = url.includes("?") ? "&" : "?";
				return {
					url: `${url}${separator}language=${encodeURIComponent(lang)}&mode=${encodeURIComponent(transcriptMode)}`,
				};
			},
		};
	});

	contribute(host, voiceDictationPlugin.id("transcribe"), (own) => {
		const file = configFile(own, VoiceDictationFile);
		let current: ResolvedDictationConfig | undefined;

		own.on(own.follow(file.attach), ({ value: state }) => {
			const evaluated = evaluateDictationConfig(state);
			current = evaluated.config;
			file.report({
				generation: state.generation,
				reporter: CONFIG_REPORTER,
				entries: [...evaluated.entries],
			});
		});

		own.contribute(Http, {
			routes: {
				[`POST ${TRANSCRIBE_PATH}`]: {
					handler: createTranscribeHandler(() => current),
				},
			},
		});
	});
});
