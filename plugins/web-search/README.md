# Web search

Gives every Pi Roam session's agent free web search and clean web page fetching tools with zero API keys or subscriptions required.

## Tools

- **`rock3r__web_search__search`**: searches the web and returns titles, URLs, snippets, and dates.
- **`rock3r__web_search__fetch`**: fetches a public `http://` or `https://` URL (blocking private/loopback IPs) and extracts readable text.

## Configuration (optional)

Works out of the box using **Bing RSS** (free, no API key). To switch backends, create `rock3r.web-search.json` in your Pi's config directory (for example `~/.config/pi/server/default/rock3r.web-search.json`):

```json
{
  "provider": "searxng",
  "endpoint": "https://searx.example.com"
}
```

Supported providers:

- `"bing"` *(default)* — free Bing RSS search, zero configuration.
- `"searxng"` — self-hosted SearXNG instance (`endpoint` required).
- `"brave"` — Brave Search API (`apiKey` required, e.g. `"$BRAVE_API_KEY"`).
- `"tavily"` — Tavily Search API (`apiKey` required, e.g. `"$TAVILY_API_KEY"`).
