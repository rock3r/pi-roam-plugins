# Changelog

## [Unreleased]

- Added zero-backend in-browser dictation fallback using a vendored, URL-patched copy of TinyASR WebAssembly (`tinyasr-web`, Apache-2.0): runs whenever no server backend is configured, with download progress shown while a language pack loads.

## [0.1.0]

- Added tap-to-start / tap-to-stop voice dictation button in the composer (`ComposerParts`, `controls` slot).
- Added authenticated server proxy (`POST /x/rock3r.voice-dictation/transcribe`) supporting both OpenAI-compatible (`/v1/audio/transcriptions`) and raw audio (`/v1/transcribe`) backends.
- Added `rock3r.voice-dictation.json` configuration file support and per-person `Dictation language` preference.
