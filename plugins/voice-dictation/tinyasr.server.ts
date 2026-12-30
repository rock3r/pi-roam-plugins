// Server routes supporting the in-browser TinyASR dictation fallback:
// - `GET /x/rock3r.voice-dictation/tinyasr/:file` serves the vendored TinyASR WebAssembly binaries.
// - `GET /x/rock3r.voice-dictation/tinyasr/models/:file` proxies pinned TinyASR model assets from Hugging Face
//   (same-origin for the page CSP; strict whitelist of known file names).

import { readFile } from "node:fs/promises";
import { pluginFile } from "@earendil-works/chord/plugins";
import type { HttpResponse } from "@earendil-works/pi-roam/v1/server";

/** Pinned commit of TelegramMessenger/TinyASR used by tinyasr-web 0.1.0. */
export const HF_TINYASR_MODELS_BASE =
	"https://huggingface.co/TelegramMessenger/TinyASR/resolve/0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239/models/";

/** WebAssembly binaries of TinyASR shipped in this plugin folder (single-threaded only; multi-thread needs COOP/COEP). */
export const TINYASR_WASM_FILES: ReadonlySet<string> = new Set(["tinyasr.wasm", "tinyasr-relaxed.wasm"]);

/** Model assets the browser fallback may download through this Pi (pinned names only). */
export const TINYASR_MODEL_FILES: ReadonlySet<string> = new Set([
	"silero_vad.onnx.gz",
	"tinypar.tpar.gz",
	"am.tzf.gz",
	"ar.tzf.gz",
	"be.tzf.gz",
	"bg-sr-hr-bs-sl-mk.tzf.gz",
	"bn.tzf.gz",
	"el.tzf.gz",
	"en-es-it-pt.tzf.gz",
	"en-km.tzf.gz",
	"en-ru-uk.tzf.gz",
	"fa.tzf.gz",
	"fr-de.tzf.gz",
	"gu-bn-pa-si-or-as.tzf.gz",
	"he.tzf.gz",
	"hi-mr-ur.tzf.gz",
	"hu-fi-et.tzf.gz",
	"id-ms.tzf.gz",
	"ja.tzf.gz",
	"ka-hy.tzf.gz",
	"kk-ky.tzf.gz",
	"ko.tzf.gz",
	"ku.tzf.gz",
	"lt-lv.tzf.gz",
	"mn.tzf.gz",
	"my.tzf.gz",
	"nl-sv-no-da-is-af.tzf.gz",
	"pl-cs-sk.tzf.gz",
	"ro-sq.tzf.gz",
	"ta-te-kn-ml.tzf.gz",
	"tg.tzf.gz",
	"th-lo.tzf.gz",
	"tk.tzf.gz",
	"tr-az.tzf.gz",
	"tt-ba.tzf.gz",
	"uz.tzf.gz",
	"vi.tzf.gz",
	"yue.tzf.gz",
	"zh.tzf.gz",
]);

const wasmCache = new Map<string, Uint8Array>();
const modelCache = new Map<string, Uint8Array>();
const MODEL_CACHE_MAX = 3;

function bytesResponse(bytes: Uint8Array, mime: string): HttpResponse {
	return {
		kind: "bytes",
		mime,
		size: bytes.byteLength,
		headers: { "cache-control": "public, max-age=31536000, immutable" },
		read: async (offset, length) => bytes.subarray(offset, Math.min(bytes.byteLength, offset + length)),
	};
}

/** Answers `GET .../tinyasr/:file` with the plugin's vendored WASM bytes. */
export async function serveTinyAsrWasm(file: string): Promise<HttpResponse> {
	if (!TINYASR_WASM_FILES.has(file)) return { kind: "error", status: 404 };
	let bytes = wasmCache.get(file);
	if (bytes === undefined) {
		try {
			bytes = new Uint8Array(await readFile(pluginFile(`tinyasr/${file}`)));
		} catch {
			return { kind: "error", status: 404 };
		}
		wasmCache.set(file, bytes);
	}
	return bytesResponse(bytes, "application/wasm");
}

/** Answers `GET .../tinyasr/models/:file` by proxying the pinned Hugging Face asset (whitelisted file names only). */
export async function serveTinyAsrModel(file: string, fetchImpl: typeof fetch = fetch): Promise<HttpResponse> {
	if (!TINYASR_MODEL_FILES.has(file)) return { kind: "error", status: 404 };
	let bytes = modelCache.get(file);
	if (bytes === undefined) {
		let upstream: Response;
		try {
			upstream = await fetchImpl(`${HF_TINYASR_MODELS_BASE}${file}`, { redirect: "follow" });
		} catch {
			return { kind: "error", status: 502 };
		}
		if (!upstream.ok) return { kind: "error", status: 502 };
		bytes = new Uint8Array(await upstream.arrayBuffer());
		modelCache.set(file, bytes);
		while (modelCache.size > MODEL_CACHE_MAX) {
			const oldest = modelCache.keys().next().value;
			if (oldest === undefined) break;
			modelCache.delete(oldest);
		}
	}
	return bytesResponse(bytes, "application/gzip");
}
