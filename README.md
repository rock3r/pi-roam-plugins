# Pi Roam Plugins

A collection of plugins for [Pi Roam](https://pi.dev), licensed under the Apache License 2.0.

## Plugins

| Plugin | ID | Description |
| --- | --- | --- |
| [Voice dictation](plugins/voice-dictation/README.md) | `rock3r.voice-dictation` | Tap-to-start / tap-to-stop microphone button in the composer backed by any configurable OpenAI-compatible or raw HTTP speech-to-text server. |
| [Quote selection](plugins/quote-selection/README.md) | `rock3r.quote-selection` | Floating **Quote** action when selecting text in the transcript timeline, inserting a formatted Markdown blockquote at the composer caret. |
| [Compaction limit](plugins/compaction-limit/README.md) | `rock3r.compaction-limit` | Configurable token compaction ceiling for models with large context windows. |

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
