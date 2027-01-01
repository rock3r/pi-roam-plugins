// Tap-to-start / tap-to-stop voice dictation control in the composer (`ComposerParts`, slot `"controls"`).
// Records audio in the browser via MediaRecorder, POSTs it to `/x/rock3r.voice-dictation/transcribe`
// (which forwards to the configured STT server), and inserts the transcript at the caret.
//
// When the backend streams (`Dictation.streaming`), the growing recording is re-transcribed every
// `streamingTickMs` while the person still speaks; `StreamedTranscript` keeps only the words a
// snapshot agrees on with the one before, and `RevealQueue` feeds them to the composer one word at
// a time, so text flows in smoothly instead of arriving in bursts. A live level meter in the
// recording pill shows the microphone's voice bands.

import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import {
	CloseSmallIcon,
	type Command,
	Popover,
	StopCircleIcon,
	useAction,
	useCommand,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	DEFAULT_STREAMING_TICK_MS,
	Dictation,
	DictationLanguage,
	type DictationLanguageCode,
	DictationModel,
	DictationTranscriptMode,
} from "./contract.ts";
import styles from "./dictate-button.module.css";
import { messages } from "./messages.ts";
import { voiceDictationPlugin } from "./plugin.ts";
import { RevealQueue } from "./reveal-queue.ts";
import { StreamedTranscript } from "./stream-text.ts";
import { configure as configureTinyAsr, transcribe as transcribeTinyAsr } from "./tinyasr/tinyasr-web.js";

type Phase = "idle" | "recording" | "transcribing";

const DICTATION_READ = ["configured", "streaming", "streamingTickMs"] as const;
const NO_PARAMS = {} as const;

/** Timeslice handed to MediaRecorder while streaming, so chunks land during recording. */
const STREAM_SLICE_MS = 1_000;

/** Reveal pace once recording has stopped: the tail types in promptly. */
const REVEAL_FAST_MS = 26;
/** Long the tail may keep typing after stop; past this the rest lands at once. */
const REVEAL_FLUSH_MS = 1_500;

/** Voice-range frequency bands (512-point FFT bin indexes) shown by the level meter. */
const METER_BANDS: readonly (readonly [number, number])[] = [
	[1, 4],
	[4, 8],
	[8, 14],
	[14, 24],
	[24, 44],
];

const TINY_LANG_BY_DICTATION: Readonly<Record<DictationLanguageCode, string>> = {
	auto: "",
	"en-US": "en",
	"it-IT": "it",
	"de-DE": "de",
	"fr-FR": "fr",
	"es-ES": "es",
	"pt-BR": "pt",
	"nl-NL": "nl",
	"ja-JP": "ja",
	"zh-CN": "zh",
};

/** Maps the dictation preference (or browser UI language for `auto`) to a TinyASR language code. */
function tinyAsrLanguage(code: DictationLanguageCode): string {
	const fixed = TINY_LANG_BY_DICTATION[code];
	if (fixed !== "") return fixed;
	const ui = (typeof navigator !== "undefined" ? navigator.language : "en").split("-")[0]?.toLowerCase() ?? "";
	return ui !== "" ? ui : "en";
}

let tinyAsrConfigured = false;

/** Configures the vendored TinyASR engine once (single-threaded; wasm/model URLs are baked into the vendored bundle). */
function ensureTinyAsrConfigured(): void {
	if (tinyAsrConfigured) return;
	tinyAsrConfigured = true;
	try {
		configureTinyAsr({ threads: 1 });
	} catch {
		// Already configured by an earlier call after a dispose.
	}
}

function tinyAsrErrorCode(error: unknown): string {
	if (error !== null && typeof error === "object" && "code" in error) {
		const code = (error as { readonly code?: unknown }).code;
		if (typeof code === "string") return code;
	}
	return "";
}

const PREFERRED_MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"] as const;

const ERROR_DISMISS_MS = 5_000;

/** Milliseconds before the first streamed tick, so the first words appear quickly. */
const FIRST_TICK_MS = 600;
/** Retry delay when the dictation hold or backend blips mid-recording. */
const TICK_RETRY_MS = 500;
/** Client-side cap for one streamed tick, so a hung request cannot stall the loop forever. */
const TICK_TIMEOUT_MS = 30_000;
/** Client-side cap for the final transcription, beyond the server's own upstream timeout. */
const FINAL_TIMEOUT_MS = 90_000;
/** First retry delay after a transient streamed tick failure; doubles up to `RETRY_MAX_MS`. */
const RETRY_BASE_MS = 500;
/** Longest wait between streamed tick retries while the backend recovers. */
const RETRY_MAX_MS = 5_000;

/** The colors a revealed word steps through as it fades in (a missing step means full color). */
const FADE_ALPHAS = [0.06, 0.3, 0.55, 0.8] as const;
const FADE_STEP_MS = 55;
const FADE_HIGHLIGHT_NAMES = FADE_ALPHAS.map((_, i) => `voice-dictation-fade-${i}`);
const fadeSupport =
	typeof CSS !== "undefined" &&
	typeof (CSS as { highlights?: { set?: unknown } }).highlights?.set === "function" &&
	typeof Highlight === "function";

/** One word fading in: its range, the step it sits at, and the timers walking it along. */
type Fade = { range: Range; step: number; timers: number[] };
const activeFades = new Set<Fade>();
const stepHighlights: (Highlight | null)[] = FADE_ALPHAS.map(() => null);

function stepHighlight(step: number): Highlight | null {
	if (!fadeSupport) return null;
	let highlight = stepHighlights[step];
	if (highlight === null) {
		highlight = new Highlight();
		stepHighlights[step] = highlight;
		CSS.highlights.set(FADE_HIGHLIGHT_NAMES[step], highlight);
	}
	return highlight;
}

/** Moves a word to its next color step (or lets it rest at full color past the last one). */
function advanceFade(fade: Fade): void {
	stepHighlights[fade.step]?.delete(fade.range);
	fade.step += 1;
	if (fade.step >= FADE_ALPHAS.length) {
		activeFades.delete(fade);
		return;
	}
	stepHighlight(fade.step)?.add(fade.range);
	fade.timers.push(window.setTimeout(() => advanceFade(fade), FADE_STEP_MS));
}

function fadeWord(range: Range): void {
	const fade: Fade = { range, step: -1, timers: [] };
	activeFades.add(fade);
	advanceFade(fade);
}

/** Stops every word mid-fade and drops its color back to full. */
function stopFades(): void {
	for (const fade of activeFades) {
		for (const timer of fade.timers) window.clearTimeout(timer);
		if (fade.step >= 0) stepHighlights[fade.step]?.delete(fade.range);
	}
	activeFades.clear();
}

/** Reveal pace for a backlog of `words`: gentle for a couple of words, brisker as it grows. */
function paceFor(words: number): number {
	if (words <= 2) return 70;
	if (words <= 6) return 48;
	return 30;
}

/** Crisp microphone SVG matching Elanor's 24x24 icon grid. */
export function MicIcon() {
	return (
		<svg aria-hidden="true" className={styles.icon} fill="currentColor" viewBox="0 0 24 24">
			<path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3Zm5.91-3h-1.73c0 2.41-1.97 4.2-4.18 4.2S7.82 13.41 7.82 11H6.09c0 3.07 2.43 5.64 5.41 6.08V20H8.5v2h7v-2h-3v-2.92c2.98-.44 5.41-3.01 5.41-6.08Z" />
		</svg>
	);
}

/** Subtle animated spinner while audio is transcribing . */
function SpinnerIcon() {
	return (
		<svg aria-hidden="true" className={styles.spinner} fill="none" viewBox="0 0 24 24">
			<circle cx="12" cy="12" opacity="0.25" r="9" stroke="currentColor" strokeWidth="2.5" />
			<path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeLinecap="round" strokeWidth="2.5" />
		</svg>
	);
}

/** Command palette / bindable shortcut to toggle voice dictation in the focused composer. */
export const ToggleDictation: Command = {
	id: voiceDictationPlugin.id("toggle"),
	title: messages.message("commandTitle"),
	icon: MicIcon,
};

/** Selects the first recording MIME type the current browser supports. */
function pickMimeType(): string {
	if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
	for (const candidate of PREFERRED_MIME_TYPES) {
		if (MediaRecorder.isTypeSupported(candidate)) return candidate;
	}
	return "";
}

/** Formats elapsed seconds as `m:ss`. */
function formatElapsed(seconds: number): string {
	const mins = Math.floor(seconds / 60);
	const secs = seconds % 60;
	return `${mins}:${String(secs).padStart(2, "0")}`;
}

/** Stops every track on `stream` so the OS microphone indicator turns off immediately. */
function stopStream(stream: MediaStream | null): void {
	if (stream === null) return;
	for (const track of stream.getTracks()) {
		try {
			track.stop();
		} catch {
			// Track already stopped.
		}
	}
}

/** Tap-to-start / tap-to-stop dictation button rendered in the composer's controls slot. */
export function DictateButton({ insert, focus }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const [language] = usePreference(DictationLanguage);
	const [transcriptMode] = usePreference(DictationTranscriptMode);
	const [selectedModel] = usePreference(DictationModel);
	const dictationHold = useHeld(Dictation, NO_PARAMS, DICTATION_READ);
	const heldDictation = dictationHold.kind === "ready" ? dictationHold.held : undefined;
	const action = useAction(heldDictation);
	const [phase, setPhase] = useState<Phase>("idle");
	const [elapsedSeconds, setElapsedSeconds] = useState(0);
	const [progressText, setProgressText] = useState<string | undefined>(undefined);
	const [errorText, setErrorText] = useState<string | undefined>(undefined);
	const [errorAction, setErrorAction] = useState<{ label: string; run: () => void } | undefined>(undefined);

	const anchorRef = useRef<HTMLSpanElement | null>(null);
	const recorderRef = useRef<MediaRecorder | null>(null);
	const streamRef = useRef<MediaStream | null>(null);
	const chunksRef = useRef<Blob[]>([]);
	const cancelRecordingRef = useRef(false);
	const abortFetchRef = useRef<AbortController | null>(null);
	const mountedRef = useRef(true);
	const latestInsertRef = useRef(insert);
	const latestFocusRef = useRef(focus);
	const latestLanguageRef = useRef(language);
	const latestModeRef = useRef(transcriptMode);
	const latestModelRef = useRef(selectedModel);
	const latestHeldRef = useRef(heldDictation);
	const latestActionRef = useRef(action);
	// Streamed dictation: whether this recording streams, its stable-prefix folder and tick loop.
	const streamingRef = useRef(false);
	const streamedRef = useRef<StreamedTranscript | null>(null);
	const tickTimerRef = useRef<number | null>(null);
	const tickInFlightRef = useRef(false);
	const streamAbortRef = useRef<AbortController | null>(null);
	const streamFailuresRef = useRef(0);
	const mimeRef = useRef("");
	const lastRecordingRef = useRef<{ blob: Blob; mimeType: string } | null>(null);
	const latestTickMsRef = useRef(DEFAULT_STREAMING_TICK_MS);
	const tickRef = useRef<(() => void) | undefined>(undefined);
	// Smooth reveal: words waiting for the composer, their typing loop, and the post-stop flush.
	const revealQueueRef = useRef<RevealQueue | null>(null);
	const revealTimerRef = useRef<number | null>(null);
	const revealStepRef = useRef<() => void>(() => {});
	const finalizeAtRef = useRef(0);
	const pendingIdleRef = useRef(false);
	// Level meter: the live audio graph and its animation frame.
	const meterAudioRef = useRef<{ context: AudioContext; analyser: AnalyserNode } | null>(null);
	const meterFrameRef = useRef<number | null>(null);
	const meterBarsRef = useRef<HTMLSpanElement | null>(null);

	latestInsertRef.current = insert;
	latestFocusRef.current = focus;
	latestLanguageRef.current = language;
	latestModeRef.current = transcriptMode;
	latestModelRef.current = selectedModel;
	latestHeldRef.current = heldDictation;
	latestActionRef.current = action;
	latestTickMsRef.current = heldDictation?.data.streamingTickMs ?? DEFAULT_STREAMING_TICK_MS;

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			cancelRecordingRef.current = true;
			const recorder = recorderRef.current;
			recorderRef.current = null;
			if (recorder !== null && recorder.state !== "inactive") {
				try {
					recorder.stop();
				} catch {
					// Already stopped.
				}
			}
			stopStream(streamRef.current);
			streamRef.current = null;
			abortFetchRef.current?.abort();
			abortFetchRef.current = null;
			streamingRef.current = false;
			streamAbortRef.current?.abort();
			streamAbortRef.current = null;
			if (tickTimerRef.current !== null) {
				window.clearTimeout(tickTimerRef.current);
				tickTimerRef.current = null;
			}
			if (revealTimerRef.current !== null) {
				window.clearTimeout(revealTimerRef.current);
				revealTimerRef.current = null;
			}
			stopFades();
			if (meterFrameRef.current !== null) {
				cancelAnimationFrame(meterFrameRef.current);
				meterFrameRef.current = null;
			}
			meterAudioRef.current?.context.close().catch(() => {});
			meterAudioRef.current = null;
		};
	}, []);

	// Tick elapsed recording time while recording.
	useEffect(() => {
		if (phase !== "recording") {
			setElapsedSeconds(0);
			return;
		}
		const startedAt = Date.now();
		const timer = window.setInterval(() => {
			setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
		}, 250);
		return () => window.clearInterval(timer);
	}, [phase]);

	// Auto-dismiss transient error notice after a few seconds; a notice with an action waits for the person.
	useEffect(() => {
		if (errorText === undefined || errorAction !== undefined) return;
		const timer = window.setTimeout(() => setErrorText(undefined), ERROR_DISMISS_MS);
		return () => window.clearTimeout(timer);
	}, [errorText, errorAction]);

	/** Stops the level meter and releases its audio graph. */
	const stopMeter = useCallback(() => {
		if (meterFrameRef.current !== null) {
			cancelAnimationFrame(meterFrameRef.current);
			meterFrameRef.current = null;
		}
		const audio = meterAudioRef.current;
		meterAudioRef.current = null;
		if (audio !== null) {
			audio.context.close().catch(() => {});
		}
	}, []);

	/** Draws the level meter: five voice-band bars driven by the live microphone spectrum. */
	const startMeter = useCallback((stream: MediaStream) => {
		try {
			const context = new AudioContext();
			context.resume().catch(() => {});
			const analyser = context.createAnalyser();
			analyser.fftSize = 512;
			analyser.smoothingTimeConstant = 0.55;
			context.createMediaStreamSource(stream).connect(analyser);
			meterAudioRef.current = { context, analyser };
			const bins = new Uint8Array(analyser.frequencyBinCount);
			const frame = () => {
				meterFrameRef.current = requestAnimationFrame(frame);
				const bars = meterBarsRef.current;
				if (bars === null) return;
				analyser.getByteFrequencyData(bins);
				const children = bars.children;
				for (let i = 0; i < children.length && i < METER_BANDS.length; i += 1) {
					const band = METER_BANDS[i];
					let sum = 0;
					for (let j = band[0]; j < band[1]; j += 1) sum += bins[j] ?? 0;
					const average = sum / (band[1] - band[0]) / 255;
					const level = Math.min(1, (average * 1.8) ** 0.7);
					(children[i] as HTMLElement).style.transform = `scaleY(${(0.14 + 0.86 * level).toFixed(3)})`;
				}
			};
			meterFrameRef.current = requestAnimationFrame(frame);
		} catch {
			// The meter is decorative: recording goes on without it.
		}
	}, []);

	/** Stops the word-by-word reveal loop, leaving nothing pending. */
	const stopReveal = useCallback(() => {
		if (revealTimerRef.current !== null) {
			window.clearTimeout(revealTimerRef.current);
			revealTimerRef.current = null;
		}
	}, []);

	/**
	 * Fades the word the composer just received, without touching the editor's DOM: the word's range
	 * is stepped through registered highlights of rising color (see the `::highlight` rules). Words
	 * appear plainly where the CSS Custom Highlight API is missing or motion is reduced.
	 */
	const fadeLastInsertedWord = useCallback((word: string) => {
		if (!fadeSupport || typeof window === "undefined") return;
		if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const selection = document.getSelection();
		const node = selection?.focusNode ?? null;
		const offset = selection?.focusOffset ?? -1;
		if (node === null || node.nodeType !== Node.TEXT_NODE || offset < word.length) return;
		const text = node.textContent ?? "";
		// The caret must sit right at the end of the word we just inserted; otherwise the selection
		// belongs to something else (another field, a stale position) and fading it would be wrong.
		if (text.slice(offset - word.length, offset) !== word) return;
		const range = document.createRange();
		range.setStart(node, offset - word.length);
		range.setEnd(node, offset);
		fadeWord(range);
	}, []);

	/** Inserts queued words one at a time, fading each in; dumps the rest once the post-stop cap is hit. */
	const revealStep = useCallback(() => {
		const queue = revealQueueRef.current;
		if (queue === null) return;
		if (queue.empty) {
			revealQueueRef.current = null;
			revealTimerRef.current = null;
			finalizeAtRef.current = 0;
			if (pendingIdleRef.current) {
				pendingIdleRef.current = false;
				if (mountedRef.current) setPhase("idle");
			}
			return;
		}
		const flushing = finalizeAtRef.current > 0 && Date.now() - finalizeAtRef.current > REVEAL_FLUSH_MS;
		const unit = flushing ? queue.flushAll() : queue.revealNext();
		if (unit !== "" && mountedRef.current) {
			latestInsertRef.current(unit);
			fadeLastInsertedWord(unit);
		}
		const pace = finalizeAtRef.current > 0 ? REVEAL_FAST_MS : paceFor(queue.size);
		revealTimerRef.current = window.setTimeout(revealStepRef.current, pace);
	}, [fadeLastInsertedWord]);
	revealStepRef.current = revealStep;

	/** Starts (or continues) the smooth word-by-word reveal of a streamed delta in the composer. */
	const revealDelta = useCallback((delta: string) => {
		if (delta === "") return;
		const queue = revealQueueRef.current ?? new RevealQueue();
		revealQueueRef.current = queue;
		queue.enqueue(delta);
		if (revealTimerRef.current === null) {
			revealTimerRef.current = window.setTimeout(revealStepRef.current, paceFor(queue.size));
		}
	}, []);

	/** Clears the pending stream tick, if any. */
	const clearStreamTick = useCallback(() => {
		if (tickTimerRef.current !== null) {
			window.clearTimeout(tickTimerRef.current);
			tickTimerRef.current = null;
		}
	}, []);

	/** Schedules the next streamed re-transcription (a no-op once streaming has stopped). */
	const scheduleNextTick = useCallback((afterMs?: number) => {
		if (tickTimerRef.current !== null || !streamingRef.current || !mountedRef.current) return;
		tickTimerRef.current = window.setTimeout(() => {
			tickTimerRef.current = null;
			tickRef.current?.();
		}, afterMs ?? latestTickMsRef.current);
	}, []);

	/** Runs one streamed re-transcription of the recording so far and reveals its stable new words. */
	const runStreamTick = useCallback(async () => {
		if (!streamingRef.current) return;
		const recorder = recorderRef.current;
		const streamed = streamedRef.current;
		if (recorder === null || recorder.state !== "recording" || streamed === null) return;
		const held = latestHeldRef.current;
		if (held === undefined || !held.data.configured || tickInFlightRef.current) {
			// The hold or backend blipped mid-recording: keep the loop alive and retry shortly.
			scheduleNextTick(TICK_RETRY_MS);
			return;
		}
		const mimeType = mimeRef.current || recorder.mimeType || "audio/webm";
		const blob = new Blob(chunksRef.current, { type: mimeType });
		if (blob.size === 0) {
			scheduleNextTick();
			return;
		}
		tickInFlightRef.current = true;
		const controller = new AbortController();
		streamAbortRef.current = controller;
		const signal =
			"any" in AbortSignal
				? AbortSignal.any([controller.signal, AbortSignal.timeout(TICK_TIMEOUT_MS)])
				: controller.signal;
		let retryInMs: number | undefined;
		try {
			const minted = await latestActionRef.current.run((ctx) =>
				held.plain.transcribeUrl(
					{
						language: latestLanguageRef.current,
						mode: latestModeRef.current,
						model: latestModelRef.current,
					},
					ctx,
				),
			);
			if (minted.kind !== "done") throw new Error("stream-url-mint-failed");
			const response = await fetch(minted.value.url, {
				method: "POST",
				headers: { "content-type": mimeType },
				body: blob,
				signal,
			});
			if (!response.ok) {
				// A backend that is gone for good stops streaming at once; anything else gets retried.
				let code = "";
				try {
					const payload = (await response.json()) as { error?: unknown };
					if (typeof payload.error === "string") code = payload.error;
				} catch {
					// Non-JSON error body.
				}
				if (code === "not_configured" || code === "auth_failed") {
					streamingRef.current = false;
					return;
				}
				throw new Error(`stream-status-${response.status}`);
			}
			const payload = (await response.json()) as { transcript?: unknown };
			const transcript = typeof payload.transcript === "string" ? payload.transcript : "";
			if (!mountedRef.current) return;
			streamFailuresRef.current = 0;
			const delta = streamed.push(transcript);
			if (delta !== "") revealDelta(delta);
		} catch {
			// Transient failures (backend busy, a dropped connection, a slow tick) keep retrying while
			// the person speaks, backing off up to RETRY_MAX_MS, so streaming resumes on its own rather
			// than waiting for Stop to flush the rest in one batch.
			if (controller.signal.aborted) return;
			streamFailuresRef.current += 1;
			retryInMs = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (streamFailuresRef.current - 1));
		} finally {
			tickInFlightRef.current = false;
			if (streamAbortRef.current === controller) streamAbortRef.current = null;
			scheduleNextTick(retryInMs);
		}
	}, [revealDelta, scheduleNextTick]);
	tickRef.current = runStreamTick;

	/** Transcribes `blob` entirely in the browser with TinyASR (WASM), used when no server backend is configured. */
	const transcribeLocally = useCallback(
		async (blob: Blob, controller: AbortController): Promise<string | undefined> => {
			ensureTinyAsrConfigured();
			const requested = tinyAsrLanguage(latestLanguageRef.current);
			const run = async (lang: string) =>
				transcribeTinyAsr(blob, {
					lang,
					signal: controller.signal,
					onProgress: (progress) => {
						if (!mountedRef.current) return;
						if (progress.phase === "download") {
							setProgressText(t("downloadProgress", Math.round(progress.progress * 100)));
						} else {
							setProgressText(t("transcribingLocal"));
						}
					},
				});
			try {
				const result = await run(requested);
				return result.text.trim();
			} catch (error) {
				if (controller.signal.aborted) return undefined;
				// A UI language without a local model falls back to English instead of failing.
				if (tinyAsrErrorCode(error) === "unsupported-language" && requested !== "en") {
					const result = await run("en");
					return result.text.trim();
				}
				throw error;
			}
		},
		[t],
	);

	/** Runs the failed recording through the on-device engine once, showing its setup while it works. */
	const transcribeStashedLocally = useCallback(() => {
		const stash = lastRecordingRef.current;
		if (stash === null) return;
		lastRecordingRef.current = null;
		setErrorText(undefined);
		setErrorAction(undefined);
		setPhase("transcribing");
		const controller = new AbortController();
		abortFetchRef.current = controller;
		void (async () => {
			try {
				const transcript = await transcribeLocally(stash.blob, controller);
				if (!mountedRef.current || controller.signal.aborted) return;
				if (transcript === undefined || transcript === "") {
					setErrorText(t("errorEmpty"));
					return;
				}
				latestInsertRef.current(transcript);
				latestFocusRef.current();
			} catch (error) {
				if (!mountedRef.current || controller.signal.aborted) return;
				const code = tinyAsrErrorCode(error);
				if (code === "download-failed") setErrorText(t("errorLocalDownload"));
				else if (code === "decode-failed") setErrorText(t("errorLocalDecode"));
				else if (code === "unsupported-language") setErrorText(t("errorLocalUnsupported"));
				else setErrorText(t("errorLocalEngine"));
			} finally {
				if (abortFetchRef.current === controller) abortFetchRef.current = null;
				if (mountedRef.current) {
					setProgressText(undefined);
					setPhase("idle");
				}
			}
		})();
	}, [t, transcribeLocally]);

	const transcribeBlob = useCallback(
		async (blob: Blob, mimeType: string) => {
			if (!mountedRef.current) return;
			if (blob.size === 0) {
				setPhase("idle");
				setErrorText(t("errorEmpty"));
				return;
			}
			setPhase("transcribing");
			lastRecordingRef.current = { blob, mimeType };
			// The final flush takes over from here: no more ticks may interleave with it.
			streamingRef.current = false;
			clearStreamTick();
			streamAbortRef.current?.abort();
			streamAbortRef.current = null;
			stopMeter();
			const controller = new AbortController();
			abortFetchRef.current = controller;
			try {
				const held = latestHeldRef.current;
				// Zero-backend mode: run TinyASR locally in the browser when the backend says it is not configured.
				if (held === undefined) {
					// The hold is not ready (the plugin's workers are reloading, or the connection blipped):
					// unknowable whether a backend exists, so never fall into a 35 MB on-device model download
					// unasked — offer it, and let the next attempt use the ready hold otherwise.
					const keepStreamed = streamedRef.current?.started === true;
					streamedRef.current = null;
					if (!keepStreamed) setErrorAction({ label: t("useLocalModel"), run: transcribeStashedLocally });
					setErrorText(t("errorFailed"));
					return;
				}
				if (!held.data.configured) {
					// Words already streamed stay; another engine's transcript of the same audio would duplicate them.
					const keepStreamed = streamedRef.current?.started === true;
					streamedRef.current = null;
					if (keepStreamed) return;
					const transcript = await transcribeLocally(blob, controller);
					if (!mountedRef.current || controller.signal.aborted) return;
					if (transcript === undefined || transcript === "") {
						setErrorText(t("errorEmpty"));
						return;
					}
					latestInsertRef.current(transcript);
					latestFocusRef.current();
					return;
				}
				const lang = latestLanguageRef.current;
				const mode = latestModeRef.current;
				const model = latestModelRef.current;
				const minted = await latestActionRef.current.run((ctx) =>
					held.plain.transcribeUrl({ language: lang, mode, model }, ctx),
				);
				if (!mountedRef.current || controller.signal.aborted) return;
				if (minted.kind !== "done") {
					if (streamedRef.current?.started !== true) {
						setErrorAction({ label: t("useLocalModel"), run: transcribeStashedLocally });
					}
					setErrorText(t("errorFailed"));
					return;
				}
				const contentType = mimeType || blob.type || "audio/webm";
				const signal =
					"any" in AbortSignal
						? AbortSignal.any([controller.signal, AbortSignal.timeout(FINAL_TIMEOUT_MS)])
						: controller.signal;
				const response = await fetch(minted.value.url, {
					method: "POST",
					headers: { "content-type": contentType },
					body: blob,
					signal,
				});
				if (!mountedRef.current) return;

				if (!response.ok) {
					let code = "";
					try {
						const payload = (await response.json()) as { error?: unknown };
						if (typeof payload.error === "string") code = payload.error;
					} catch {
						// Non-JSON error body.
					}
					if (code === "not_configured") {
						// Words already streamed stay; duplicating them from another engine would double the text.
						const keepStreamed = streamedRef.current?.started === true;
						streamedRef.current = null;
						if (!keepStreamed) setErrorAction({ label: t("useLocalModel"), run: transcribeStashedLocally });
						setErrorText(t("errorNotConfigured"));
						return;
					}
					if (code === "unreachable") {
						if (streamedRef.current?.started !== true) {
							setErrorAction({ label: t("useLocalModel"), run: transcribeStashedLocally });
						}
						setErrorText(t("errorUnreachable"));
					} else if (code === "auth_failed") {
						if (streamedRef.current?.started !== true) {
							setErrorAction({ label: t("useLocalModel"), run: transcribeStashedLocally });
						}
						setErrorText(t("errorAuth"));
					} else {
						if (streamedRef.current?.started !== true) {
							setErrorAction({ label: t("useLocalModel"), run: transcribeStashedLocally });
						}
						setErrorText(t("errorFailed"));
					}
					return;
				}

				const payload = (await response.json()) as { transcript?: unknown };
				const transcript = typeof payload.transcript === "string" ? payload.transcript.trim() : "";
				const streamed = streamedRef.current;
				if (transcript === "") {
					// Words already streamed count as success; nothing at all dictated is an error.
					if (streamed === null || !streamed.started) setErrorText(t("errorEmpty"));
					streamedRef.current = null;
					lastRecordingRef.current = null;
					return;
				}
				lastRecordingRef.current = null;
				if (streamed !== null) {
					// Final flush: reveal only what the streamed ticks have not already emitted.
					const rest = streamed.finish(transcript);
					streamedRef.current = null;
					if (rest !== "") {
						finalizeAtRef.current = Date.now();
						revealDelta(rest);
					}
					latestFocusRef.current();
					return;
				}
				latestInsertRef.current(transcript);
				latestFocusRef.current();
			} catch (error) {
				if (!mountedRef.current) return;
				if (error instanceof DOMException && error.name === "AbortError") return;
				if (controller.signal.aborted) return;
				const code = tinyAsrErrorCode(error);
				if (code === "download-failed") setErrorText(t("errorLocalDownload"));
				else if (code === "decode-failed") setErrorText(t("errorLocalDecode"));
				else if (code === "unsupported-language") setErrorText(t("errorLocalUnsupported"));
				else if (code === "engine-failed") setErrorText(t("errorLocalEngine"));
				else if (code !== "") setErrorText(t("errorLocalEngine"));
				else {
					if (streamedRef.current?.started !== true) {
						setErrorAction({ label: t("useLocalModel"), run: transcribeStashedLocally });
					}
					setErrorText(t("errorUnreachable"));
				}
			} finally {
				if (abortFetchRef.current === controller) abortFetchRef.current = null;
				if (mountedRef.current) {
					setProgressText(undefined);
					if (revealQueueRef.current !== null) {
						// The spinner stays until the last word has been revealed — and the flush cap
						// bounds that wait even when this path did not come through the finalize.
						pendingIdleRef.current = true;
						if (finalizeAtRef.current === 0) finalizeAtRef.current = Date.now();
					} else {
						setPhase("idle");
					}
				}
			}
		},
		[t, transcribeLocally, transcribeStashedLocally, revealDelta, clearStreamTick, stopMeter],
	);

	const startRecording = useCallback(async () => {
		setErrorText(undefined);
		setErrorAction(undefined);
		lastRecordingRef.current = null;
		if (!window.isSecureContext) {
			setErrorText(t("errorInsecure"));
			return;
		}
		if (typeof MediaRecorder === "undefined" || navigator.mediaDevices?.getUserMedia === undefined) {
			setErrorText(t("errorUnsupported"));
			return;
		}

		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				audio: {
					echoCancellation: true,
					noiseSuppression: true,
					autoGainControl: true,
				},
			});
		} catch (error) {
			if (!mountedRef.current) return;
			const name = error instanceof DOMException ? error.name : "";
			if (name === "NotAllowedError" || name === "PermissionDeniedError") {
				setErrorText(t("errorPermission"));
			} else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
				setErrorText(t("errorNoMic"));
			} else {
				setErrorText(t("errorRecording"));
			}
			return;
		}

		if (!mountedRef.current) {
			stopStream(stream);
			return;
		}

		const mimeType = pickMimeType();
		let recorder: MediaRecorder;
		try {
			recorder = mimeType === "" ? new MediaRecorder(stream) : new MediaRecorder(stream, { mimeType });
		} catch {
			stopStream(stream);
			setErrorText(t("errorUnsupported"));
			return;
		}

		const held = latestHeldRef.current;
		const canStream = (held?.data.configured ?? false) && held?.data.streaming !== false;

		streamRef.current = stream;
		recorderRef.current = recorder;
		chunksRef.current = [];
		cancelRecordingRef.current = false;
		streamingRef.current = canStream;
		streamFailuresRef.current = 0;
		streamedRef.current = canStream ? new StreamedTranscript() : null;
		mimeRef.current = mimeType;
		// A previous session's reveal never lingers past a new start.
		stopReveal();
		const leftover = revealQueueRef.current;
		if (leftover !== null && !leftover.empty) latestInsertRef.current(leftover.flushAll());
		revealQueueRef.current = null;
		finalizeAtRef.current = 0;
		pendingIdleRef.current = false;

		recorder.ondataavailable = (event) => {
			if (event.data.size > 0) chunksRef.current.push(event.data);
		};

		recorder.onerror = () => {
			stopStream(streamRef.current);
			streamRef.current = null;
			recorderRef.current = null;
			chunksRef.current = [];
			if (mountedRef.current) {
				setPhase("idle");
				setErrorText(t("errorRecording"));
			}
		};

		recorder.onstop = () => {
			const recordedChunks = chunksRef.current;
			const actualMime = recorder.mimeType || mimeType || "audio/webm";
			chunksRef.current = [];
			recorderRef.current = null;
			stopStream(streamRef.current);
			streamRef.current = null;

			if (!mountedRef.current) return;
			if (cancelRecordingRef.current) {
				cancelRecordingRef.current = false;
				setPhase("idle");
				return;
			}
			const blob = new Blob(recordedChunks, { type: actualMime });
			void transcribeBlob(blob, actualMime);
		};

		recorder.start(canStream ? STREAM_SLICE_MS : undefined);
		setPhase("recording");
		startMeter(stream);
		if (canStream) scheduleNextTick(FIRST_TICK_MS);
	}, [t, transcribeBlob, stopReveal, startMeter, scheduleNextTick]);

	const stopAndTranscribe = useCallback(() => {
		const recorder = recorderRef.current;
		if (recorder === null || recorder.state === "inactive") {
			stopStream(streamRef.current);
			streamRef.current = null;
			setPhase("idle");
			return;
		}
		cancelRecordingRef.current = false;
		recorder.stop();
	}, []);

	const cancelActive = useCallback(() => {
		if (phase === "recording") {
			cancelRecordingRef.current = true;
			// Streaming stops at once; words already revealed stay, the rest of the recording is discarded.
			streamingRef.current = false;
			streamedRef.current = null;
			clearStreamTick();
			streamAbortRef.current?.abort();
			streamAbortRef.current = null;
			stopReveal();
			stopFades();
			revealQueueRef.current = null;
			finalizeAtRef.current = 0;
			pendingIdleRef.current = false;
			stopMeter();
			lastRecordingRef.current = null;
			const recorder = recorderRef.current;
			if (recorder !== null && recorder.state !== "inactive") {
				recorder.stop();
			} else {
				stopStream(streamRef.current);
				streamRef.current = null;
				setPhase("idle");
			}
			return;
		}
		if (phase === "transcribing") {
			abortFetchRef.current?.abort();
			abortFetchRef.current = null;
			setPhase("idle");
		}
	}, [phase, clearStreamTick, stopReveal, stopMeter]);

	const toggle = useCallback(() => {
		if (phase === "idle") {
			void startRecording();
		} else if (phase === "recording") {
			stopAndTranscribe();
		} else {
			cancelActive();
		}
	}, [phase, startRecording, stopAndTranscribe, cancelActive]);

	useCommand(ToggleDictation, toggle);

	return (
		<span className={styles.root} ref={anchorRef}>
			{phase === "recording" ? (
				<>
					<Tooltip.Root>
						<Tooltip.Trigger
							render={
								<button
									aria-label={t("stopDictation")}
									className={styles.recordingPill}
									data-voice-dictation="recording"
									onClick={stopAndTranscribe}
									type="button"
								/>
							}
						>
							<span aria-hidden="true" className={styles.dot} />
							<span aria-hidden="true" className={styles.meter} ref={meterBarsRef}>
								{METER_BANDS.map((band) => (
									<span key={band.join("-")} className={styles.bar} />
								))}
							</span>
							<span className={styles.timer}>{formatElapsed(elapsedSeconds)}</span>
							<StopCircleIcon />
						</Tooltip.Trigger>
						<Tooltip.Portal>
							<Tooltip.Positioner side="top">
								<Tooltip.Popup>{t("stopDictation")}</Tooltip.Popup>
							</Tooltip.Positioner>
						</Tooltip.Portal>
					</Tooltip.Root>
					<Tooltip.Root>
						<Tooltip.Trigger
							render={
								<IconButton
									aria-label={t("cancelDictation")}
									data-voice-dictation-cancel=""
									density="default"
									hierarchy="tertiary"
									onClick={cancelActive}
								/>
							}
						>
							<CloseSmallIcon />
						</Tooltip.Trigger>
						<Tooltip.Portal>
							<Tooltip.Positioner side="top">
								<Tooltip.Popup>{t("cancelDictation")}</Tooltip.Popup>
							</Tooltip.Positioner>
						</Tooltip.Portal>
					</Tooltip.Root>
				</>
			) : phase === "transcribing" ? (
				<Tooltip.Root>
					<Tooltip.Trigger
						render={
							<IconButton
								aria-busy="true"
								aria-label={progressText ?? t("transcribing")}
								data-voice-dictation="transcribing"
								density="default"
								hierarchy="tertiary"
								onClick={cancelActive}
							/>
						}
					>
						<SpinnerIcon />
					</Tooltip.Trigger>
					<Tooltip.Portal>
						<Tooltip.Positioner side="top">
							<Tooltip.Popup>{progressText ?? t("transcribing")}</Tooltip.Popup>
						</Tooltip.Positioner>
					</Tooltip.Portal>
				</Tooltip.Root>
			) : (
				<Tooltip.Root>
					<Tooltip.Trigger
						render={
							<IconButton
								aria-label={t("startDictation")}
								data-voice-dictation="idle"
								density="default"
								hierarchy="tertiary"
								onClick={toggle}
							/>
						}
					>
						<MicIcon />
					</Tooltip.Trigger>
					<Tooltip.Portal>
						<Tooltip.Positioner side="top">
							<Tooltip.Popup>{t("startDictation")}</Tooltip.Popup>
						</Tooltip.Positioner>
					</Tooltip.Portal>
				</Tooltip.Root>
			)}

			{errorText === undefined ? null : (
				<Popover.Root
					popup={{
						open: true,
						onOpenChange: (open) => {
							if (!open) setErrorText(undefined);
						},
					}}
				>
					<Popover.Portal>
						<Popover.Positioner align="end" anchor={anchorRef} side="top" sideOffset={8}>
							<Popover.Popup
								className={styles.errorPopup}
								data-voice-dictation-error=""
								finalFocus={false}
								initialFocus={false}
							>
								<div className={styles.errorBody}>
									<span className={styles.errorText}>{errorText}</span>
									<button
										aria-label={t("dismiss")}
										className={styles.errorClose}
										onClick={() => {
											setErrorText(undefined);
											setErrorAction(undefined);
										}}
										type="button"
									>
										<CloseSmallIcon />
									</button>
								</div>
								{errorAction === undefined ? null : (
									<button className={styles.errorAction} onClick={errorAction.run} type="button">
										{errorAction.label}
									</button>
								)}
							</Popover.Popup>
						</Popover.Positioner>
					</Popover.Portal>
				</Popover.Root>
			)}
		</span>
	);
}
