# Changelog

## [0.2.1]

- Streaming dictation no longer stalls when an early snapshot mishears a word later revised: only words two snapshots agree on are emitted, and a revision of already-shown words realigns and continues streaming instead of waiting for Stop.

## [0.2.0]

- Streaming dictation: faster cadence (tick every second by default, first words within ~0.6 s), a self-healing tick loop (transient failures back off and keep retrying while speaking, hold blips retry; 30 s per-tick cap, 90 s final cap), revealed words that fade in via the CSS Custom Highlight API (plainly where unsupported, and with `prefers-reduced-motion` respected), and a **Use the on-device model this once** action on transcription failures that runs that recording through TinyASR with its setup shown. A backend may opt out via `capabilities.streaming: false`; new config keys `streaming` and `streamingTickMs`.
- Streaming dictation against server backends: the growing recording is re-transcribed on an interval while you speak, stable words appear one by one at a smooth typing pace, and the recording pill gains a live microphone level meter. Zero-backend TinyASR dictation stays batch.
- Added zero-backend in-browser dictation fallback using a vendored, URL-patched copy of TinyASR WebAssembly (`tinyasr-web`, Apache-2.0): runs whenever no server backend is configured, with download progress shown while a language pack loads.

## [0.1.0]

- Added tap-to-start / tap-to-stop voice dictation button in the composer (`ComposerParts`, `controls` slot).
- Added authenticated server proxy (`POST /x/rock3r.voice-dictation/transcribe`) supporting both OpenAI-compatible (`/v1/audio/transcriptions`) and raw audio (`/v1/transcribe`) backends.
- Added `rock3r.voice-dictation.json` configuration file support and per-person `Dictation language` preference.
