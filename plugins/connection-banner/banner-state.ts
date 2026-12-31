// Pure logic deciding which connection banner (if any) to show from the page's connection state.

/** Mirror of Chord's `ConnectionState` values used by `PageConnection`. */
export type PageConnectionState = "connecting" | "connected" | "waiting";

/** What the banner says is wrong. */
export type BannerKind = "offline" | "waiting" | "connecting" | "auth-expired";

/**
 * Returns the banner kind for `state`/`online`, or `undefined` while connected.
 * `authExpired` is set when an active probe saw the page redirect off-origin (e.g. a Cloudflare Access login).
 */
export function bannerKindOf(
	state: PageConnectionState | undefined,
	online: boolean,
	authExpired = false,
): BannerKind | undefined {
	if (state === "connected") return undefined;
	if (!online) return "offline";
	if (authExpired) return "auth-expired";
	return state === "waiting" ? "waiting" : "connecting";
}
