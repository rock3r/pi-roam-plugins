# Compaction limit

Compacts conversations at a configurable token ceiling, by model family and exact model, instead of letting large-window models fill their whole window. The ceiling is turned into Durable's per-model `reserveTokens` (`contextWindow - ceiling`) using each model's real context window from the live model catalog.

The existing context window indicator in the composer footer shows the effective compaction limit: its meter and `used/size` text measure against the plugin ceiling when one overrides the model window, and its **Context** popover adds a **Compaction limit** section naming the override, the model window, the rule and the reserve tokens. No separate figure is added.

## Configuration

Create `rock3r.compaction-limit.json` in your Pi's config directory (for example `~/.config/pi/server/default/rock3r.compaction-limit.json`):

```json
{
  "limit": 500000,
  "families": {
    "anthropic": 400000,
    "gemini": 500000,
    "openai": 300000
  },
  "models": {
    "01a2c67a-fc8c-767c-b061-305e62e3859d/gemini-4-neon": 250000
  }
}
```

- `limit`: ceiling for every model that is neither in a configured family nor an exact `models` entry (default `500000`).
- `families`: ceilings for the Anthropic, Gemini and OpenAI model families (defaults `400000`, `500000`, `300000`). A model's family is read from its id (`claude…`, `gemini…`, `gpt…`/`o1…`/`codex…`), then from its provider type.
- `models`: exact overrides keyed `<provider-id>/<model-id>` (the provider's Pi Roam thing id and the model id). These win over `families` and `limit`.
- For a model whose window is larger than its ceiling, `reserveTokens = contextWindow - ceiling`; a model at or below its ceiling is left on Durable's default reserve (`16384`).
- Model context windows are **not** listed here: they are read from the session's model providers, so a re-added provider or a refreshed catalog keeps working. The obsolete `windows` key is reported and ignored.
- Edits are hot-reloaded live across sessions without restarting Pi.
