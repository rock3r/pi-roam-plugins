// Server facet for voice dictation: registers per-person preferences, watches `rock3r.voice-dictation.json`,
// probes backend models/capabilities (`/v1/models` with `/health` fallback), mints single-use upload URLs via
// `Dictation`, and serves `POST /x/rock3r.voice-dictation/transcribe` to signed-in people.

import { type Ctx, contribute, defineFacet, forbidden, reportError, type Static } from "@earendil-works/pi-roam/v1";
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
	DEFAULT_MODEL_CHOICE,
	DEFAULT_STREAMING_TICK_MS,
	Dictation,
	DictationLanguage,
	type DictationLanguageCode,
	DictationModel,
	type DictationModelInfo,
	DictationTranscriptMode,
	isDictationLanguage,
	isTranscriptMode,
	MAX_AUDIO_BYTES,
	TINYASR_PATH,
	TRANSCRIBE_PATH,
	type TranscriptMode,
} from "./contract.ts";
import { voiceDictationPlugin } from "./plugin.ts";
import { serveTinyAsrModel, serveTinyAsrWasm } from "./tinyasr.server.ts";

export type DiscoveredModel = Static<typeof DictationModelInfo>;

export type BackendCapabilities = {
	readonly configured: boolean;
	readonly defaultModel: string;
	readonly models: readonly DiscoveredModel[];
	/** Whether streamed dictation may run against this backend (config and reported capability permitting). */
	readonly streaming: boolean;
};

const EMPTY_CAPABILITIES: BackendCapabilities = {
	configured: false,
	defaultModel: "",
	models: [],
	streaming: true,
};

const STT_MODEL_PATTERN = /whisper|transcribe|asr|stt|parakeet|nemotron|voxtral|cohere-transcribe|moonshine|tinyasr/i;
const TRANSCRIPT_MODE_MODEL_PATTERN = /cohere-transcribe-2/i;
const PROBE_TIMEOUT_MS = 5_000;

/** Infers whether a model supports `transcript_mode` (`clean` / `verbatim`). */
export function modelSupportsTranscriptMode(id: string, rawCapabilities: unknown, configOverride: boolean): boolean {
	if (rawCapabilities !== null && typeof rawCapabilities === "object" && !Array.isArray(rawCapabilities)) {
		const modes = (rawCapabilities as { transcriptModes?: unknown }).transcriptModes;
		if (Array.isArray(modes)) {
			return modes.includes("clean");
		}
	}
	if (configOverride) return true;
	return TRANSCRIPT_MODE_MODEL_PATTERN.test(id);
}

/** Reads a backend's explicit `streaming` capability flag (absent: the backend does not say). */
function reportedStreaming(capabilities: unknown): boolean | undefined {
	if (capabilities !== null && typeof capabilities === "object" && !Array.isArray(capabilities)) {
		const streaming = (capabilities as { streaming?: unknown }).streaming;
		if (typeof streaming === "boolean") return streaming;
	}
	return undefined;
}

/**
 * Resolves whether streamed dictation may run: the config must not turn it off, and a backend that
 * explicitly reports `streaming: false` (per model, or backend-wide via `/health`) is respected.
 * A backend that says nothing is assumed to be streamable, since streaming only re-transcribes the
 * growing recording through the same batch endpoint.
 */
function resolveStreaming(config: ResolvedDictationConfig, reported: boolean | undefined): boolean {
	return config.streaming && reported !== false;
}

/**
 * Probes `{endpoint}/v1/models` (falling back to `{endpoint}/health`) to discover available STT models
 * and whether each supports `transcript_mode`. Never throws; returns config fallback if unreachable.
 */
export async function probeBackendCapabilities(
	config: ResolvedDictationConfig | undefined,
	fetchImpl: typeof fetch = fetch,
): Promise<BackendCapabilities> {
	if (config === undefined) return EMPTY_CAPABILITIES;

	const fallbackModel = config.model ?? "";
	const fallbackList: DiscoveredModel[] =
		fallbackModel === ""
			? []
			: [
					{
						id: fallbackModel,
						supportsTranscriptMode: modelSupportsTranscriptMode(
							fallbackModel,
							undefined,
							config.transcriptModeParam,
						),
					},
				];

	const headers: Record<string, string> = {};
	if (config.token !== undefined) headers.authorization = `Bearer ${config.token}`;

	try {
		const res = await fetchImpl(`${config.endpoint}/v1/models`, {
			method: "GET",
			headers,
			signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
		});
		if (res.ok) {
			const payload = (await res.json()) as { data?: unknown };
			if (Array.isArray(payload.data)) {
				const rawEntries = payload.data.filter(
					(item): item is { id: string; capabilities?: unknown } =>
						item !== null && typeof item === "object" && typeof (item as { id?: unknown }).id === "string",
				);
				// When pointing at a multi-purpose gateway (OpenAI/Groq), filter to audio/transcription models.
				const filtered =
					rawEntries.length <= 10
						? rawEntries
						: rawEntries.filter(
								(item) =>
									STT_MODEL_PATTERN.test(item.id) || (config.model !== undefined && item.id === config.model),
							);
				const seen = new Set<string>();
				const models: DiscoveredModel[] = [];
				let reported: boolean | undefined;
				for (const item of filtered) {
					if (seen.has(item.id)) continue;
					seen.add(item.id);
					models.push({
						id: item.id,
						supportsTranscriptMode: modelSupportsTranscriptMode(
							item.id,
							item.capabilities,
							config.transcriptModeParam,
						),
					});
					const flag = reportedStreaming(item.capabilities);
					if (flag !== undefined) reported = reported === undefined ? flag : reported || flag;
				}
				const defaultModel = config.model ?? models[0]?.id ?? "";
				if (defaultModel !== "" && !seen.has(defaultModel)) {
					models.unshift({
						id: defaultModel,
						supportsTranscriptMode: modelSupportsTranscriptMode(
							defaultModel,
							undefined,
							config.transcriptModeParam,
						),
					});
				}
				return { configured: true, defaultModel, models, streaming: resolveStreaming(config, reported) };
			}
		}
	} catch {
		// Fall through to `/health` probe.
	}

	try {
		const healthRes = await fetchImpl(`${config.endpoint}/health`, {
			method: "GET",
			headers,
			signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
		});
		if (healthRes.ok) {
			const payload = (await healthRes.json()) as { model?: unknown; capabilities?: unknown };
			const modelId =
				typeof payload.model === "string" && payload.model.trim() !== "" ? payload.model.trim() : fallbackModel;
			if (modelId !== "") {
				return {
					configured: true,
					defaultModel: config.model ?? modelId,
					models: [
						{
							id: modelId,
							supportsTranscriptMode: modelSupportsTranscriptMode(
								modelId,
								payload.capabilities,
								config.transcriptModeParam,
							),
						},
					],
					streaming: resolveStreaming(config, reportedStreaming(payload.capabilities)),
				};
			}
		}
	} catch {
		// Backend temporarily unreachable; keep config fallback.
	}

	return {
		configured: true,
		defaultModel: fallbackModel,
		models: fallbackList,
		streaming: resolveStreaming(config, undefined),
	};
}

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
	capabilities: BackendCapabilities,
	audio: Buffer,
	contentType: string,
	language: DictationLanguageCode,
	mode: TranscriptMode,
	requestedModel: string | undefined,
	signal: AbortSignal | undefined,
): { readonly url: string; readonly init: RequestInit } {
	const headers: Record<string, string> = {};
	if (config.token !== undefined) {
		headers.authorization = `Bearer ${config.token}`;
	}

	const selectedModel =
		requestedModel !== undefined && requestedModel !== DEFAULT_MODEL_CHOICE
			? requestedModel
			: (config.model ?? (capabilities.defaultModel || "whisper-1"));

	const discovered = capabilities.models.find((m) => m.id === selectedModel);
	const sendTranscriptMode =
		discovered?.supportsTranscriptMode ??
		modelSupportsTranscriptMode(selectedModel, undefined, config.transcriptModeParam);

	if (config.protocol === "raw") {
		headers["content-type"] = contentType;
		const params = new URLSearchParams({ language });
		if (sendTranscriptMode) params.set("transcript_mode", mode);
		if (selectedModel !== "" && selectedModel !== "whisper-1") params.set("model", selectedModel);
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
	form.append("model", selectedModel || "whisper-1");
	if (language !== "auto") {
		form.append("language", language);
	}
	if (sendTranscriptMode) {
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
	getCapabilities: () => BackendCapabilities = () => EMPTY_CAPABILITIES,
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
		const requestedModel = request.query.get("model")?.trim() || undefined;
		const contentType = sanitizeAudioContentType(request.headers.get("content-type"));

		const signals: AbortSignal[] = [AbortSignal.timeout(config.timeoutMs)];
		if (ctx.abortSignal !== undefined) signals.push(ctx.abortSignal);
		const signal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);

		const { url, init } = buildUpstreamRequest(
			config,
			getCapabilities(),
			audio,
			contentType,
			language,
			mode,
			requestedModel,
			signal,
		);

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
	self.contribute(Preferences, [DictationLanguage, DictationModel, DictationTranscriptMode]);
	self.contribute(ConfigFiles, [VoiceDictationFile]);

	let current: ResolvedDictationConfig | undefined;
	let currentCapabilities: BackendCapabilities = EMPTY_CAPABILITIES;
	const capabilityListeners = new Set<() => void>();
	const notifyCapabilities = () => {
		for (const listener of capabilityListeners) listener();
	};
	let probeSeq = 0;

	const refreshCapabilities = (config: ResolvedDictationConfig | undefined) => {
		const seq = ++probeSeq;
		void probeBackendCapabilities(config).then((next) => {
			if (seq !== probeSeq) return;
			currentCapabilities = next;
			notifyCapabilities();
		});
	};

	host.serve(Dictation, (_params, principal, own) => {
		if (principal.kind !== "person") {
			throw forbidden("rock3r.voice-dictation: only people can dictate");
		}
		const signIns = own.get(SignIns, {});
		const tick = own.writable(0);
		const notify = () => tick.set(tick.value + 1);
		own.open(
			async () => {
				capabilityListeners.add(notify);
				// Refresh lazily if the backend was down when config first loaded.
				if (current !== undefined && currentCapabilities.models.length === 0) {
					refreshCapabilities(current);
				}
				return notify;
			},
			() => {
				capabilityListeners.delete(notify);
			},
		);
		return {
			configured: own.derive([tick], () => currentCapabilities.configured),
			defaultModel: own.derive([tick], () => currentCapabilities.defaultModel),
			models: own.derive([tick], () => [...currentCapabilities.models]),
			streaming: own.derive([tick], () => currentCapabilities.streaming),
			streamingTickMs: own.derive([tick], () => current?.streamingTickMs ?? DEFAULT_STREAMING_TICK_MS),
			transcribeUrl: async ({ language, mode, model }, ctx) => {
				const caller = ctx.principal;
				if (caller?.kind !== "person" || caller.signIn === undefined) {
					throw forbidden("rock3r.voice-dictation: transcription requires a signed-in person");
				}
				const { url } = await signIns.urlToken({ signIn: caller.signIn, path: TRANSCRIBE_PATH }, ctx);
				const params = new URLSearchParams({
					language: language ?? "auto",
					mode: mode ?? "clean",
				});
				if (model !== undefined && model !== DEFAULT_MODEL_CHOICE) {
					params.set("model", model);
				}
				const separator = url.includes("?") ? "&" : "?";
				return { url: `${url}${separator}${params.toString()}` };
			},
		};
	});

	contribute(host, voiceDictationPlugin.id("transcribe"), (own) => {
		const file = configFile(own, VoiceDictationFile);

		own.on(own.follow(file.attach), ({ value: state }) => {
			const evaluated = evaluateDictationConfig(state);
			current = evaluated.config;
			file.report({
				generation: state.generation,
				reporter: CONFIG_REPORTER,
				entries: [...evaluated.entries],
			});
			refreshCapabilities(current);
		});

		own.contribute(Http, {
			routes: {
				[`POST ${TRANSCRIBE_PATH}`]: {
					handler: createTranscribeHandler(
						() => current,
						fetch,
						() => currentCapabilities,
					),
				},
				[`GET ${TINYASR_PATH}/:file`]: {
					public: true,
					handler: async (request) => serveTinyAsrWasm(request.params.file ?? ""),
				},
				[`GET ${TINYASR_PATH}/models/:file`]: {
					public: true,
					handler: async (request) => serveTinyAsrModel(request.params.file ?? ""),
				},
			},
			csp: {
				"worker-src": ["blob:"],
			},
		});
	});
});
