// User-facing strings for the connection banner plugin.

import { connectionBannerPlugin } from "./plugin.ts";

export const messages = connectionBannerPlugin.messages({
	en: {
		offlineTitle: "You're offline",
		offlineDetail: "Check your internet connection. Reconnecting automatically when you're back.",
		waitingTitle: "Connection to Pi lost — reconnecting…",
		waitingDetail: "If your sign-in or Cloudflare Access session expired, reload the page and sign in again.",
		connectingTitle: "Connecting to Pi…",
		connectingDetail: "Waiting for the server to answer…",
		authExpiredTitle: "Your access session may have expired",
		authExpiredDetail: "Cloudflare Access redirected the page to sign in. Reload the page to authenticate again.",
		reload: "Reload",
	},
});
