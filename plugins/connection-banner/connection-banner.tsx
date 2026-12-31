// A prominent fixed banner at the top of the page whenever the page's connection to Pi is not "connected".
// Shown after a short delay (so a regular page load doesn't flash), and stays until connected again.
// When disconnected for a while, probes the page URL once: if it redirects off-origin (e.g. Cloudflare Access
// login), the banner switches to an explicit "access session expired — reload and sign in" message.

import type { ConnectionState } from "@earendil-works/pi-roam/v1";
import {
	CloudOffIcon,
	CloudSyncIcon,
	createPortal,
	PageConnection,
	useMessages,
	useRegistry,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { type BannerKind, bannerKindOf } from "./banner-state.ts";
import styles from "./connection-banner.module.css";
import { messages } from "./messages.ts";

/** Wait this long before showing the banner so normal initial connects never flash it. */
const SHOW_DELAY_MS = 1000;
/** How long the connection must stay down before probing whether the page redirects to an auth page. */
const AUTH_PROBE_DELAY_MS = 1800;

function BannerIcon({ kind }: { readonly kind: BannerKind }) {
	if (kind === "auth-expired") return <WarningIcon />;
	if (kind === "connecting") return <CloudSyncIcon />;
	return <CloudOffIcon />;
}

/** Page-hold component that draws the connection banner over everything while disconnected. */
export function ConnectionBanner() {
	const { t } = useMessages(messages);
	const state: ConnectionState | undefined = useRegistry(PageConnection);
	const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
	const [visible, setVisible] = useState(false);
	const [authExpired, setAuthExpired] = useState(false);
	const disconnectTimer = useRef<number | undefined>(undefined);
	const probeTimer = useRef<number | undefined>(undefined);
	const probeAbort = useRef<AbortController | null>(null);
	const wasDisconnected = useRef(false);

	// Follow browser online/offline events.
	useEffect(() => {
		const goOnline = () => setOnline(true);
		const goOffline = () => setOnline(false);
		window.addEventListener("online", goOnline);
		window.addEventListener("offline", goOffline);
		return () => {
			window.removeEventListener("online", goOnline);
			window.removeEventListener("offline", goOffline);
		};
	}, []);

	// Track the connection state: show the banner after SHOW_DELAY_MS of continuous disconnection.
	useEffect(() => {
		if (state === "connected") {
			wasDisconnected.current = false;
			if (disconnectTimer.current !== undefined) {
				window.clearTimeout(disconnectTimer.current);
				disconnectTimer.current = undefined;
			}
			setVisible(false);
			setAuthExpired(false);
			return;
		}
		if (!wasDisconnected.current) {
			wasDisconnected.current = true;
			disconnectTimer.current = window.setTimeout(() => {
				disconnectTimer.current = undefined;
				setVisible(true);
			}, SHOW_DELAY_MS);
		}
	}, [state]);

	// While visible and disconnected, probe the page once for a cross-origin redirect (expired CF Access, etc.).
	useEffect(() => {
		if (!visible || state === "connected" || !online) {
			if (probeTimer.current !== undefined) {
				window.clearTimeout(probeTimer.current);
				probeTimer.current = undefined;
			}
			probeAbort.current?.abort();
			probeAbort.current = null;
			return;
		}
		if (authExpired) return;
		probeTimer.current = window.setTimeout(() => {
			probeTimer.current = undefined;
			const controller = new AbortController();
			probeAbort.current = controller;
			void fetch(window.location.href, {
				method: "GET",
				cache: "no-store",
				credentials: "same-origin",
				// Manual redirects surface as an opaque redirect response without needing CSP connect-src
				// permission for the cross-origin login page (e.g. Cloudflare Access).
				redirect: "manual",
				signal: controller.signal,
			})
				.then((response) => {
					if (controller.signal.aborted) return;
					if (response.type === "opaqueredirect") {
						setAuthExpired(true);
						return;
					}
					if (response.type === "cors") {
						try {
							const finalUrl = new URL(response.url);
							if (finalUrl.origin !== window.location.origin) setAuthExpired(true);
						} catch {
							// Ignore malformed response URLs.
						}
					}
				})
				.catch(() => {
					// Network errors just mean we're still offline; keep waiting.
				});
		}, AUTH_PROBE_DELAY_MS);
		return () => {
			if (probeTimer.current !== undefined) {
				window.clearTimeout(probeTimer.current);
				probeTimer.current = undefined;
			}
			probeAbort.current?.abort();
			probeAbort.current = null;
		};
	}, [visible, state, online, authExpired]);

	useEffect(
		() => () => {
			if (disconnectTimer.current !== undefined) window.clearTimeout(disconnectTimer.current);
			probeAbort.current?.abort();
		},
		[],
	);

	const kind = bannerKindOf(state, online, authExpired);
	if (!visible || kind === undefined) return null;

	const [title, detail] =
		kind === "auth-expired"
			? [t("authExpiredTitle"), t("authExpiredDetail")]
			: kind === "offline"
				? [t("offlineTitle"), t("offlineDetail")]
				: kind === "waiting"
					? [t("waitingTitle"), t("waitingDetail")]
					: [t("connectingTitle"), t("connectingDetail")];

	return createPortal(
		<div
			className={styles.banner}
			data-connection-banner={kind}
			data-kind={kind}
			role={kind === "connecting" ? "status" : "alert"}
		>
			<div className={styles.group}>
				<span aria-hidden="true" className={styles.icon}>
					<BannerIcon kind={kind} />
				</span>
				<span className={styles.title}>{title}</span>
				<span className={styles.detail}>{detail}</span>
			</div>
			<button className={styles.reload} onClick={() => window.location.reload()} type="button">
				{t("reload")}
			</button>
		</div>,
		document.body,
	);
}
