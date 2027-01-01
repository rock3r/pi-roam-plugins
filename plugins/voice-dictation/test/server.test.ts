// Tests for voice-dictation config parsing, message catalog, and the server transcription handler.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Ctx, PersonId } from "@earendil-works/pi-roam/v1";
import type { HttpRequest } from "@earendil-works/pi-roam/v1/server";
import { DEFAULT_TIMEOUT_MS, type DictationConfigState, evaluateDictationConfig } from "../config.server.ts";
import { DEFAULT_STREAMING_TICK_MS, DICTATION_LANGUAGES } from "../contract.ts";
import { messages } from "../messages.ts";
import {
	createTranscribeHandler,
	filenameForAudioContentType,
	probeBackendCapabilities,
	sanitizeAudioContentType,
} from "../server.ts";
import {
	HF_TINYASR_MODELS_BASE,
	serveTinyAsrModel,
	serveTinyAsrWasm,
	TINYASR_MODEL_FILES,
	TINYASR_WASM_FILES,
} from "../tinyasr.server.ts";

function fakeState(
	pi: DictationConfigState["layers"]["pi"],
	admin: DictationConfigState["layers"]["admin"] = { kind: "absent" },
): DictationConfigState {
	return { name: "rock3r.voice-dictation.json", generation: 1, layers: { pi, admin }, problems: [] };
}

function fakeRequest(options: { audio: Uint8Array; contentType?: string; language?: string }): HttpRequest {
	const headers = new Headers();
	if (options.contentType !== undefined) headers.set("content-type", options.contentType);
	const query = new URLSearchParams();
	if (options.language !== undefined) query.set("language", options.language);
	return {
		method: "POST",
		path: "/x/rock3r.voice-dictation/transcribe",
		params: {},
		query,
		headers,
		origin: "https://pi.example",
		provenance: { kind: "loopback" },
		framer: undefined,
		nonce: "test-nonce",
		remoteAddress: "127.0.0.1",
		json: async () => {
			throw new Error("not JSON");
		},
		body: async function* () {
			if (options.audio.byteLength > 0) yield options.audio;
		},
	} as unknown as HttpRequest;
}

function fakeCtx(kind: "person" | "server" = "person"): Ctx {
	const principal =
		kind === "person"
			? { kind: "person" as const, person: "01950000-0000-7000-8000-000000000001" as PersonId }
			: { kind: "server" as const };
	return { principal } as unknown as Ctx;
}

describe("messages", () => {
	it("provides labels for every supported dictation language", () => {
		for (const lang of DICTATION_LANGUAGES) {
			const msg = messages.message("languageOption", lang);
			assert.equal(msg.key, "languageOption");
		}
	});
});

describe("evaluateDictationConfig", () => {
	it("defaults protocol to openai and allows optional token", () => {
		const { config, entries } = evaluateDictationConfig(
			fakeState({
				kind: "read",
				value: { endpoint: "http://127.0.0.1:8788/" },
				sources: [],
			}),
		);
		assert.deepEqual(entries, []);
		assert.deepEqual(config, {
			endpoint: "http://127.0.0.1:8788",
			protocol: "openai",
			timeoutMs: DEFAULT_TIMEOUT_MS,
			transcriptModeParam: false,
			streaming: true,
			streamingTickMs: DEFAULT_STREAMING_TICK_MS,
		});
	});

	it("resolves $ENV_VAR tokens, protocol, model, and admin overrides", () => {
		const { config, entries } = evaluateDictationConfig(
			fakeState(
				{
					kind: "read",
					value: {
						endpoint: "http://127.0.0.1:8788",
						protocol: "raw",
						model: "whisper-1",
						token: "$STT_TOKEN",
						timeoutMs: 30_000,
					},
					sources: [],
				},
				{
					kind: "read",
					value: { timeoutMs: 45_000 },
					sources: [],
				},
			),
			{ STT_TOKEN: "from-env" },
		);
		assert.deepEqual(entries, []);
		assert.deepEqual(config, {
			endpoint: "http://127.0.0.1:8788",
			protocol: "raw",
			model: "whisper-1",
			token: "from-env",
			timeoutMs: 45_000,
			transcriptModeParam: true,
			streaming: true,
			streamingTickMs: DEFAULT_STREAMING_TICK_MS,
		});
	});

	it("resolves streaming settings, including admin overrides", () => {
		const { config, entries } = evaluateDictationConfig(
			fakeState(
				{
					kind: "read",
					value: { endpoint: "http://127.0.0.1:8788", streaming: false, streamingTickMs: 750 },
					sources: [],
				},
				{
					kind: "read",
					value: { streaming: true, streamingTickMs: 2_500 },
					sources: [],
				},
			),
		);
		assert.deepEqual(entries, []);
		assert.deepEqual(config, {
			endpoint: "http://127.0.0.1:8788",
			protocol: "openai",
			timeoutMs: DEFAULT_TIMEOUT_MS,
			transcriptModeParam: false,
			streaming: true,
			streamingTickMs: 2_500,
		});
	});

	it("reports invalid entries without leaking values", () => {
		const { config, entries } = evaluateDictationConfig(
			fakeState({
				kind: "read",
				value: {
					endpoint: "ftp://bad.host",
					protocol: "grpc",
					token: "$MISSING_VAR",
					streamingTickMs: 10,
					extra: 1,
				},
				sources: [],
			}),
			{},
		);
		assert.equal(config, undefined);
		assert.equal(entries.length, 5);
		for (const entry of entries) {
			assert.equal(entry.text.includes("bad.host"), false);
			assert.equal(entry.text.includes("MISSING_VAR"), false);
		}
	});
});

describe("audio MIME helpers", () => {
	it("sanitizes content-type and picks matching multipart filenames", () => {
		assert.equal(sanitizeAudioContentType("audio/webm;codecs=opus"), "audio/webm;codecs=opus");
		assert.equal(sanitizeAudioContentType("text/html"), "audio/webm");
		assert.equal(filenameForAudioContentType("audio/mp4"), "dictation.m4a");
		assert.equal(filenameForAudioContentType("audio/wav"), "dictation.wav");
		assert.equal(filenameForAudioContentType("audio/webm;codecs=opus"), "dictation.webm");
	});
});

describe("createTranscribeHandler", () => {
	it("rejects non-person principals with 403", async () => {
		const handler = createTranscribeHandler(() => ({
			endpoint: "http://127.0.0.1:8788",
			protocol: "openai",
			timeoutMs: 10_000,
			transcriptModeParam: false,
			streaming: true,
			streamingTickMs: DEFAULT_STREAMING_TICK_MS,
		}));
		const res = await handler(fakeRequest({ audio: Buffer.from("abc") }), fakeCtx("server"));
		assert.deepEqual(res, { kind: "json", status: 403, value: { error: "forbidden" } });
	});

	it("answers 503 when not configured", async () => {
		const handler = createTranscribeHandler(() => undefined);
		const res = await handler(fakeRequest({ audio: Buffer.from("abc") }), fakeCtx());
		assert.deepEqual(res, { kind: "json", status: 503, value: { error: "not_configured" } });
	});

	it("sends multipart form data to /v1/audio/transcriptions in openai mode", async () => {
		let seenUrl = "";
		let seenAuth = "";
		let seenModel = "";
		let seenLanguage = "";
		let seenMode = "";
		let seenFileName = "";

		const mockFetch: typeof fetch = async (input, init) => {
			seenUrl = String(input);
			const headers = new Headers(init?.headers);
			seenAuth = headers.get("authorization") ?? "";
			const form = init?.body as FormData;
			seenModel = String(form.get("model") ?? "");
			seenLanguage = String(form.get("language") ?? "");
			seenMode = String(form.get("transcript_mode") ?? "");
			const file = form.get("file") as File;
			seenFileName = file.name;
			return new Response(JSON.stringify({ text: "  Hello Pi Roam  " }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		};

		const handler = createTranscribeHandler(
			() => ({
				endpoint: "https://stt.example",
				protocol: "openai",
				model: "gpt-4o-mini-transcribe",
				token: "secret-tok",
				timeoutMs: 10_000,
				transcriptModeParam: true,
				streaming: true,
				streamingTickMs: DEFAULT_STREAMING_TICK_MS,
			}),
			mockFetch,
		);
		const res = await handler(
			fakeRequest({ audio: Buffer.from("m4a-bytes"), contentType: "audio/mp4", language: "en-US" }),
			fakeCtx(),
		);

		assert.equal(seenUrl, "https://stt.example/v1/audio/transcriptions");
		assert.equal(seenAuth, "Bearer secret-tok");
		assert.equal(seenModel, "gpt-4o-mini-transcribe");
		assert.equal(seenLanguage, "en-US");
		assert.equal(seenMode, "clean");
		assert.equal(seenFileName, "dictation.m4a");
		assert.deepEqual(res, { kind: "json", value: { transcript: "Hello Pi Roam" } });
	});

	it("forwards raw bytes to /v1/transcribe in raw mode", async () => {
		let seenUrl = "";
		let seenContentType = "";
		const mockFetch: typeof fetch = async (input, init) => {
			seenUrl = String(input);
			seenContentType = new Headers(init?.headers).get("content-type") ?? "";
			return new Response(JSON.stringify({ transcript: "Raw mode works" }), { status: 200 });
		};
		const handler = createTranscribeHandler(
			() => ({
				endpoint: "http://127.0.0.1:8788",
				protocol: "raw",
				timeoutMs: 10_000,
				transcriptModeParam: true,
				streaming: true,
				streamingTickMs: DEFAULT_STREAMING_TICK_MS,
			}),
			mockFetch,
		);
		const res = await handler(
			fakeRequest({ audio: Buffer.from("opus-bytes"), contentType: "audio/webm;codecs=opus", language: "auto" }),
			fakeCtx(),
		);
		assert.equal(seenUrl, "http://127.0.0.1:8788/v1/transcribe?language=auto&transcript_mode=clean");
		assert.equal(seenContentType, "audio/webm;codecs=opus");
		assert.deepEqual(res, { kind: "json", value: { transcript: "Raw mode works" } });
	});
});

describe("probeBackendCapabilities", () => {
	it("discovers models and transcript_mode support from /v1/models", async () => {
		const mockFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					object: "list",
					data: [
						{
							id: "mlx-community/cohere-transcribe-2.0-8bit",
							capabilities: { transcriptModes: ["clean", "verbatim"] },
						},
						{ id: "whisper-1" },
					],
				}),
				{ status: 200 },
			);
		const caps = await probeBackendCapabilities(
			{
				endpoint: "http://127.0.0.1:8788",
				protocol: "openai",
				timeoutMs: 10_000,
				transcriptModeParam: false,
				streaming: true,
				streamingTickMs: DEFAULT_STREAMING_TICK_MS,
			},
			mockFetch,
		);
		assert.equal(caps.configured, true);
		assert.equal(caps.defaultModel, "mlx-community/cohere-transcribe-2.0-8bit");
		assert.deepEqual(caps.models, [
			{ id: "mlx-community/cohere-transcribe-2.0-8bit", supportsTranscriptMode: true },
			{ id: "whisper-1", supportsTranscriptMode: false },
		]);
		// A backend that says nothing about streaming is assumed to be streamable.
		assert.equal(caps.streaming, true);
	});

	it("respects a backend that reports streaming: false, and a config that turns streaming off", async () => {
		const mockFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					object: "list",
					data: [{ id: "slow-model", capabilities: { streaming: false } }],
				}),
				{ status: 200 },
			);
		const base = {
			endpoint: "http://127.0.0.1:8788",
			protocol: "openai" as const,
			timeoutMs: 10_000,
			transcriptModeParam: false,
			streamingTickMs: DEFAULT_STREAMING_TICK_MS,
		};
		const reported = await probeBackendCapabilities({ ...base, streaming: true }, mockFetch);
		assert.equal(reported.streaming, false);
		const overridden = await probeBackendCapabilities(
			{ ...base, streaming: false },
			async () => new Response(JSON.stringify({ data: [{ id: "fast-model" }] }), { status: 200 }),
		);
		assert.equal(overridden.streaming, false);
	});

	it("respects streaming: false reported by /health", async () => {
		let calls = 0;
		const mockFetch: typeof fetch = async () => {
			calls += 1;
			if (calls === 1) return new Response("{}", { status: 404 });
			return new Response(JSON.stringify({ ok: true, model: "cohere", capabilities: { streaming: false } }), {
				status: 200,
			});
		};
		const caps = await probeBackendCapabilities(
			{
				endpoint: "http://127.0.0.1:8788",
				protocol: "raw",
				timeoutMs: 10_000,
				transcriptModeParam: true,
				streaming: true,
				streamingTickMs: DEFAULT_STREAMING_TICK_MS,
			},
			mockFetch,
		);
		assert.equal(caps.configured, true);
		assert.equal(caps.streaming, false);
	});
});

describe("tinyasr asset routes", () => {
	it("whitelists only the shipped wasm binaries and known model files", () => {
		assert.equal(TINYASR_WASM_FILES.has("tinyasr.wasm"), true);
		assert.equal(TINYASR_WASM_FILES.has("tinyasr-relaxed.wasm"), true);
		assert.equal(TINYASR_MODEL_FILES.has("silero_vad.onnx.gz"), true);
		assert.equal(TINYASR_MODEL_FILES.has("en-ru-uk.tzf.gz"), true);
		assert.equal(TINYASR_MODEL_FILES.has("../package.json"), false);
	});

	it("answers 404 for files outside the whitelist", async () => {
		const wasm = await serveTinyAsrWasm("../../package.json");
		assert.equal(wasm.kind, "error");
		const model = await serveTinyAsrModel("env");
		assert.equal(model.kind, "error");
	});

	it("proxies whitelisted model files from the pinned Hugging Face commit with immutable cache headers", async () => {
		let seen = "";
		const mockFetch: typeof fetch = async (input) => {
			seen = String(input);
			return new Response(new Uint8Array([1, 2, 3]));
		};
		const res = await serveTinyAsrModel("tinypar.tpar.gz", mockFetch);
		assert.equal(seen, `${HF_TINYASR_MODELS_BASE}tinypar.tpar.gz`);
		assert.equal(res.kind, "bytes");
		if (res.kind === "bytes") {
			assert.equal(res.size, 3);
			assert.equal(res.mime, "application/gzip");
			const slice = await res.read(1, 10, {} as never);
			assert.deepEqual([...slice], [2, 3]);
		}
	});
});
