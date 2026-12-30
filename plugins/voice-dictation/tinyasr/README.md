# Vendored tinyasr-web

This folder contains a modified copy of [`tinyasr-web@0.1.0`](https://www.npmjs.com/package/tinyasr-web)
(Apache-2.0, built on [TinyASR](https://github.com/dkaraush/tinyasr) by its authors), used for the zero-backend
in-browser dictation fallback.

## Modifications

Only the asset URLs were changed so everything is served by this plugin's own HTTP routes:

- `MODEL_BASE` now points to `/x/rock3r.voice-dictation/tinyasr/models/` (proxied by `tinyasr.server.ts` from
  the pinned Hugging Face commit, so the page CSP stays same-origin).
- The `wasmUrl` table now points to `/x/rock3r.voice-dictation/tinyasr/<name>.wasm` (served from files here).
- The trailing `sourceMappingURL` comment was removed.

`tinyasr.wasm` and `tinyasr-relaxed.wasm` are copied unmodified from `tinyasr-web@0.1.0`.

The original `LICENSE` and `NOTICE` are kept beside this file.
