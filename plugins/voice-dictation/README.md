# Voice dictation

Tap-to-start / tap-to-stop voice dictation in Pi Roam's composer, backed by any configurable HTTP speech-to-text server.

## What it adds

- **Composer mic button** (`ComposerParts`, `controls` slot): tap to record, tap again to stop and transcribe, or press `×` to cancel. Inserts transcribed text at the caret without clearing your draft.
- **Command palette / keybinding**: **Toggle voice dictation** (`rock3r.voice-dictation.toggle`).
- **Zero-backend in-browser fallback**: when no transcription server is configured (or the server answers `not_configured`), dictation runs locally in the browser with [TinyASR](https://github.com/dkaraush/tinyasr) WebAssembly. No audio leaves the device; the first use of a language downloads a ~35 MB model pack into the browser's Cache Storage. English, Italian, Spanish, Portuguese, German, French, Dutch, Japanese, Chinese and ~70 more languages are supported.
- **Dictation preferences** (**Your Settings → Preferences → Voice dictation**):
  - **Dictation language**: Auto-detect or an explicit language hint.
  - **Transcript style**: **Clean** (default — strips filler words and repetitions on servers that support `transcript_mode`) or **Verbatim**.
- **Authenticated server proxy** (`POST /x/rock3r.voice-dictation/transcribe`): keeps the upstream endpoint and credentials strictly on the server.

## Configuration

Create `rock3r.voice-dictation.json` in your Pi's config directory (for example `~/.config/pi/server/default/rock3r.voice-dictation.json`, mode `0600`):

### OpenAI-compatible server (default)

Works with OpenAI, Groq, local `whisper.cpp`, Speaches, or any server implementing `POST /v1/audio/transcriptions`:

```json
{
  "endpoint": "https://api.openai.com",
  "protocol": "openai",
  "model": "gpt-4o-mini-transcribe",
  "token": "$OPENAI_API_KEY",
  "timeoutMs": 60000
}
```

### Raw audio server

For a server implementing `POST /v1/transcribe?language=...` with a raw `audio/*` request body returning `{ "transcript": "..." }` or `{ "text": "..." }`:

```json
{
  "endpoint": "http://127.0.0.1:8788",
  "protocol": "raw",
  "token": "$STT_TOKEN",
  "timeoutMs": 60000
}
```

- `token` is optional (omit it for unauthenticated local servers) and accepts either a literal bearer token or a `$ENV_VAR` reference.
- `transcriptModeParam` *(optional boolean; defaults to `true` for `"raw"`, `false` for `"openai"`)*: set `true` on OpenAI-compatible servers that accept a `transcript_mode` (`clean` / `verbatim`) form field (such as Cohere Transcribe 2).
- Changes are picked up live without restarting Pi.
