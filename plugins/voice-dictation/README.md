# Voice dictation

Tap-to-start / tap-to-stop voice dictation in Pi Roam's composer, backed by any configurable HTTP speech-to-text server.

## What it adds

- **Composer mic button** (`ComposerParts`, `controls` slot): tap to record, tap again to stop and transcribe, or press `×` to cancel. Inserts transcribed text at the caret without clearing your draft.
- **Streaming text** (on by default): while a server backend is configured, the recording is re-transcribed every second or so as you speak, and confirmed words appear in the composer one by one, fading in, with a live **level meter** in the recording pill. Words appear once two snapshots agree on them (usually after a couple of ticks); a blipped connection retries instead of dropping the stream, and stopping flushes the last words promptly.
- **Command palette / keybinding**: **Toggle voice dictation** (`rock3r.voice-dictation.toggle`).
- **Zero-backend in-browser fallback**: when no transcription server is configured (or the server answers `not_configured`), dictation runs locally in the browser with [TinyASR](https://github.com/dkaraush/tinyasr) WebAssembly. No audio leaves the device; the first use of a language downloads a ~35 MB model pack into the browser's Cache Storage. English, Italian, Spanish, Portuguese, German, French, Dutch, Japanese, Chinese and ~70 more languages are supported.
- **Dictation preferences** (**Your Settings → Preferences → Voice dictation**):
  - **Dictation language**: Auto-detect or an explicit language hint.
  - **Transcript style**: **Clean** (default — strips filler words and repetitions on servers that support `transcript_mode`) or **Verbatim**.
- **Authenticated server proxy** (`POST /x/rock3r.voice-dictation/transcribe`): keeps the upstream endpoint and credentials strictly on the server.

## Streaming dictation

With a server backend configured, dictation streams: while you speak, the growing recording is
re-transcribed every `streamingTickMs` (default 2 s) through the same transcription endpoint, and
only the words each snapshot agrees on with the one before are appended to the composer, cut at
word boundaries — so a word still in flux is never committed mid-sound (the first snapshot holds
back its last two words until the next confirms them). If a later snapshot revises words already
shown, the composer cannot take them back; streaming realigns at the last agreeing word boundary
and keeps going instead of stalling. Each tick's words then appear one by one (a gentle typing pace
that speeds up as the backlog grows); on stop the last words flush within a second and a half. A failed tick never nags: streaming quietly stops for
that recording and the usual batch transcription at stop completes the text.

This needs nothing from the backend beyond the existing batch endpoint — fast models (such as
Cohere Transcribe 2 on Apple silicon, at roughly 50× real time) make it feel live. A backend can
opt out by reporting `"streaming": false` in its `capabilities` (`/v1/models` per model or
`/health` backend-wide), and the config can force it off (see below). Words already streamed stay
in the composer when a recording is cancelled; only the unspoken-at-cancel tail is discarded.

The loop is self-healing: a failed tick (a hiccup on the way to the Pi, a dropped connection, a
busy backend) backs off and keeps retrying while you speak, and the loop re-keys itself if the
hold blips mid-recording; only `not_configured` / `auth_failed` stop streaming for that recording,
and stopping still flushes the whole recording. Each tick is capped at 30 s so a hung request
cannot stall the stream forever, and the final transcription at stop is capped at 90 s. New words fade in (the CSS Custom
Highlight API, when the browser has it — else plainly), with `prefers-reduced-motion` respected.

## On-device fallback

When a transcription fails — the backend unreachable, its token rejected, or this Pi's dictation
state momentarily unavailable (say, right after a plugin reload) — the error notice gains a
**Use the on-device model this once** button. Pressing it runs that recording through the in-browser
TinyASR engine instead, showing the model pack's download progress while it sets up, and inserts
the transcript as usual. The button waits for you (the notice does not self-dismiss) and always
means that one recording; the next one goes through the server again. A Pi with no transcription
server configured at all still dictates on-device without asking, as before.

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
- `streaming` *(optional boolean; default `true`)*: whether dictation streams text while you speak. Set `false` for the classic record-then-transcribe behavior, or on rate-limited hosted endpoints.
- `streamingTickMs` *(optional number; default `1000`, range 500–10000)*: how often the growing recording is re-transcribed while you speak. Smaller values feel more live but send more (growing) uploads — fine on a LAN, heavier over a WAN.
- Changes are picked up live without restarting Pi.
