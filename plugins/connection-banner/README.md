# Connection banner

Shows a prominent full-width banner across the top of the page whenever Pi Roam's connection to the server is lost or reconnecting, instead of relying only on the small cloud icon in the title bar.

## What it does

- After ~1 s of continuous disconnection (`connecting` or `waiting`), a high-contrast warning banner appears at the top of the page and stays until the connection is back.
- Messages distinguish:
  - **Offline** (browser reports no internet) — "You're offline. Check your internet connection."
  - **Connection lost — reconnecting…** — includes the hint that an expired sign-in or **Cloudflare Access** session may be the cause, and offers a **Reload** button.
  - **Connecting to Pi…** while a reconnect attempt is in flight.
  - **Your access session may have expired** (in negative red) when a probe of the page URL redirects off-origin (e.g. to Cloudflare Access login) — tells you to reload and sign in again.
- Works on desktop and phone; uses Elanor semantic tokens so it matches light and dark themes.
