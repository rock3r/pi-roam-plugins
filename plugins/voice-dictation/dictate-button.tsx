// Tap-to-start / tap-to-stop voice dictation control in the composer (`ComposerParts`, slot `"controls"`).
// Records audio in the browser via MediaRecorder, POSTs it to `/x/rock3r.voice-dictation/transcribe`
// (which forwards to the configured STT server), and inserts the transcript at the caret.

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
	Dictation,
	DictationLanguage,
	type DictationLanguageCode,
	DictationModel,
	DictationTranscriptMode,
} from "./contract.ts";
import styles from "./dictate-button.module.css";
import { messages } from "./messages.ts";
import { voiceDictationPlugin } from "./plugin.ts";
import { configure as configureTinyAsr, transcribe as transcribeTinyAsr } from "./tinyasr/tinyasr-web.js";

type Phase = "idle" | "recording" | "transcribing";

const DICTATION_READ = ["configured"] as const;
const NO_PARAMS = {} as const;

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

	latestInsertRef.current = insert;
	latestFocusRef.current = focus;
	latestLanguageRef.current = language;
	latestModeRef.current = transcriptMode;
	latestModelRef.current = selectedModel;
	latestHeldRef.current = heldDictation;
	latestActionRef.current = action;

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

	// Auto-dismiss transient error notice after a few seconds.
	useEffect(() => {
		if (errorText === undefined) return;
		const timer = window.setTimeout(() => setErrorText(undefined), ERROR_DISMISS_MS);
		return () => window.clearTimeout(timer);
	}, [errorText]);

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

	const transcribeBlob = useCallback(
		async (blob: Blob, mimeType: string) => {
			if (!mountedRef.current) return;
			if (blob.size === 0) {
				setPhase("idle");
				setErrorText(t("errorEmpty"));
				return;
			}
			setPhase("transcribing");
			const controller = new AbortController();
			abortFetchRef.current = controller;
			try {
				const held = latestHeldRef.current;
				// Zero-backend mode: when no server transcription backend is configured, run TinyASR locally in the browser.
				if (held === undefined || !held.data.configured) {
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
					setErrorText(t("errorFailed"));
					return;
				}
				const contentType = mimeType || blob.type || "audio/webm";
				const response = await fetch(minted.value.url, {
					method: "POST",
					headers: { "content-type": contentType },
					body: blob,
					signal: controller.signal,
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
						// No backend after all: fall back to the in-browser TinyASR engine.
						const transcript = await transcribeLocally(blob, controller);
						if (!mountedRef.current || controller.signal.aborted) return;
						if (transcript === undefined || transcript === "") {
							setErrorText(t("errorNotConfigured"));
							return;
						}
						latestInsertRef.current(transcript);
						latestFocusRef.current();
					} else if (code === "unreachable") setErrorText(t("errorUnreachable"));
					else if (code === "auth_failed") setErrorText(t("errorAuth"));
					else setErrorText(t("errorFailed"));
					return;
				}

				const payload = (await response.json()) as { transcript?: unknown };
				const transcript = typeof payload.transcript === "string" ? payload.transcript.trim() : "";
				if (transcript === "") {
					setErrorText(t("errorEmpty"));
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
				else setErrorText(t("errorUnreachable"));
			} finally {
				if (abortFetchRef.current === controller) abortFetchRef.current = null;
				if (mountedRef.current) {
					setPhase("idle");
					setProgressText(undefined);
				}
			}
		},
		[t, transcribeLocally],
	);

	const startRecording = useCallback(async () => {
		setErrorText(undefined);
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

		streamRef.current = stream;
		recorderRef.current = recorder;
		chunksRef.current = [];
		cancelRecordingRef.current = false;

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

		recorder.start();
		setPhase("recording");
	}, [t, transcribeBlob]);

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
	}, [phase]);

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
										onClick={() => setErrorText(undefined)}
										type="button"
									>
										<CloseSmallIcon />
									</button>
								</div>
							</Popover.Popup>
						</Popover.Positioner>
					</Popover.Portal>
				</Popover.Root>
			)}
		</span>
	);
}
