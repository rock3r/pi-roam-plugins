# Retry policy

Aggressive retries with exponential backoff for transient model failures — especially **Gemini 503 "currently experiencing high demand"** spikes, plus overloaded/rate-limited/network errors across providers.

## What it sets

The plugin contributes two run settings to every session's harness:

- **`stream`** (`HarnessSettings.stream` → pi-ai per-request retries): passes `maxRetries` and `maxRetryDelayMs` so short transient failures (408/409/429/5xx) are retried **inside the same attempt** (0.5 s → 8 s backoff, capped at `providerMaxRetryDelayMs`) without logging failed answers into the transcript.
- **`retry`** (`HarnessSettings.retry` → Durable generation retries): if a request still fails after the provider-level retries, the whole attempt is retried with longer backoff (`2 s, 4 s, 8 s, 16 s, 30 s, 30 s, …`) instead of failing the run after the stock 3 retries. Non-retryable errors (quota/billing/usage limits) still fail fast; Stop/Escape aborts a pending retry immediately.

Defaults (roughly **7–8 minutes** of total transient-failure resilience):

```json
{
  "enabled": true,
  "maxRetries": 10,
  "baseDelayMs": 2000,
  "maxAgentDelayMs": 30000,
  "providerMaxRetries": 6,
  "providerMaxRetryDelayMs": 60000
}
```

## Configuration

Optional — defaults apply with no file. To tune, create `rock3r.retry-policy.json` in the Pi's config directory (for example `~/.config/pi/server/default/rock3r.retry-policy.json`):

| Setting | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Enable/disable all retries (passes `enabled` to Durable's retry policy). |
| `maxRetries` | `10` | Durable retries after a request still failed (stock Pi Roam: `3`). |
| `baseDelayMs` | `2000` | First Durable retry delay; doubles per attempt. |
| `maxAgentDelayMs` | `30000` | Cap on each Durable retry delay. |
| `providerMaxRetries` | `6` | pi-ai per-request retries (`StreamOptions.maxRetries`). |
| `providerMaxRetryDelayMs` | `60000` | Cap on provider-requested retry delays (`StreamOptions.maxRetryDelayMs`). |

Changes are hot-reloaded into every session worker without restarting Pi.
