# Compaction limit

Compacts conversations at a configurable token ceiling for models with large context windows, while leaving smaller-window models on their defaults.

## Configuration

Create `rock3r.compaction-limit.json` in your Pi's config directory (for example `~/.config/pi/server/default/rock3r.compaction-limit.json`):

```json
{
  "limit": 400000,
  "windows": {
    "0195a000-0000-7000-8000-000000000001": {
      "claude-sonnet-4-6": 1000000,
      "claude-opus-4-6": 1000000
    }
  }
}
```

- `limit`: token count at which compaction should trigger (default `400000`).
- `windows`: map of Pi Roam model provider ID → `{ "<model-id>": <contextWindowTokens> }`. Any model whose context window exceeds `limit` gets `reserveTokens = contextWindow - limit`.
- Edits are hot-reloaded live across sessions without restarting Pi.
