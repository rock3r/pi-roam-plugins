# Pi Roam Plugins

A collection of plugins for [Pi Roam](https://pi.dev), licensed under the Apache License 2.0.

## Plugins

| Plugin | ID | Description |
| --- | --- | --- |
| [Voice dictation](plugins/voice-dictation/README.md) | `rock3r.voice-dictation` | Tap-to-start / tap-to-stop microphone button in the composer backed by any configurable OpenAI-compatible or raw HTTP speech-to-text server. |
| [Quote selection](plugins/quote-selection/README.md) | `rock3r.quote-selection` | Floating **Quote** action (`Alt+R`) when selecting text in the transcript timeline, inserting a formatted Markdown blockquote on a new line in the composer. |
| [Compaction limit](plugins/compaction-limit/README.md) | `rock3r.compaction-limit` | Configurable token compaction ceiling for models with large context windows. |
| [Pi provider bridge](plugins/pi-provider-bridge/README.md) | `rock3r.pi-provider-bridge` | Generic wrapper that bridges any configured Pi coding-agent provider extension (OAuth / API key, model refresh, custom streaming) into Pi Roam. |
| [Web search](plugins/web-search/README.md) | `rock3r.web-search` | Free web search (Bing RSS by default, optional SearXNG / Brave / Tavily) and SSRF-safe web page fetcher for agents. |
| [Side chats](plugins/side-chats/README.md) | `rock3r.side-chats` | Codex-style forked side chats from main with a side-conversation policy, send-to-main button, and hover/long-press message toolbar (time, copy Markdown, fork). |
| [Retry policy](plugins/retry-policy/README.md) | `rock3r.retry-policy` | Aggressive retries with backoff for transient model failures such as Gemini 503 high-demand spikes. |
| [Connection banner](plugins/connection-banner/README.md) | `rock3r.connection-banner` | Prominent top-of-page banner when the connection is lost/reconnecting (with Cloudflare Access expiry hint and reload button). |

## Installing

Install this repository as a plugin source in Pi Roam:

```sh
pi-roam plugin install git:github.com/rock3r/pi-roam-plugins
```

Or from a local checkout:

```sh
npm install --ignore-scripts
pi-roam plugin install /path/to/pi-roam-plugins
```

Then configure any plugin that requires server-side settings (see each plugin's README).

## Development

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

## License

Apache License 2.0 — see [LICENSE](LICENSE).
