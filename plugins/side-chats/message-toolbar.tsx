// On-hover (mouse) and on-long-press (touch) mini toolbar under transcript messages and prompts:
// shows when the message was sent/completed, a Copy action (copies the exact Markdown for answers or the
// prompt text for user messages), and a Fork action that creates a new side chat forked at that message.
// Mounted as a zero-footprint composer part in the `below` slot and rendered through a portal on `document.body`.

import { CopyButton, IconButton } from "@earendil-works/elanor-react";
import type { EntryId } from "@earendil-works/pi-durable";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { CallSplitIcon, createPortal, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { SubagentPane } from "@earendil-works/pi-roam/v1/web/subagents";
import {
	type ComposerButtonProps,
	useOpenConversation,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useRef, useState } from "react";
import { SideChats } from "./contract.ts";
import { answerMarkdownOf } from "./markdown-registry.ts";
import styles from "./message-toolbar.module.css";
import { messages } from "./messages.ts";
import { parseRowKey } from "./row-key.ts";

const STATE_READ = ["main", "chats"] as const;
const TOOLBAR_ATTR = "data-side-chat-toolbar";
const LONG_PRESS_MS = 450;
const HIDE_DELAY_MS = 200;

type ActiveMessage = {
	readonly key: string;
	readonly kind: "user" | "answer";
	readonly top: number;
	readonly left: number;
	readonly timeLabel?: string;
	readonly timeDateTime?: string;
	readonly entryId?: number;
	readonly answerAt?: number;
	readonly copyText: string;
};

function promptTextOf(row: HTMLElement): string {
	const root = row.querySelector<HTMLElement>("[data-transcript-user]");
	if (root === null) return (row.innerText ?? "").trim();
	const bubble = root.firstElementChild ?? root;
	const clone = bubble.cloneNode(true) as HTMLElement;
	for (const node of clone.querySelectorAll("time, button, svg, [data-transcript-actions], [role='status']")) {
		node.remove();
	}
	return (clone.textContent ?? "").trim();
}

function describeRow(row: HTMLElement, kind: "user" | "answer"): ActiveMessage | undefined {
	const key = row.getAttribute("data-row-key");
	if (key === null) return undefined;
	const parsed = parseRowKey(key);
	if (parsed === undefined || parsed.kind !== kind) return undefined;

	let copyText = "";
	if (kind === "answer") {
		const registered = answerMarkdownOf(key);
		if (registered !== undefined) {
			copyText = registered;
		} else {
			const article = row.querySelector<HTMLElement>('[data-transcript-answer="final"]');
			copyText = (article?.innerText ?? row.innerText ?? "").trim();
		}
	} else {
		copyText = promptTextOf(row);
	}

	const timeEl = row.querySelector("time");
	const timeLabel = timeEl?.textContent?.trim() || undefined;
	const timeDateTime = timeEl?.getAttribute("datetime") ?? undefined;

	const rect = row.getBoundingClientRect();
	const top = Math.max(8, Math.min(window.innerHeight - 42, rect.bottom + 6));
	const left = Math.max(8, Math.min(window.innerWidth - 240, rect.left + 12));

	return {
		key,
		kind,
		top,
		left,
		...(timeLabel === undefined ? {} : { timeLabel }),
		...(timeDateTime === null ? {} : { timeDateTime }),
		...(parsed.kind === "user"
			? { entryId: parsed.entryId }
			: {
					answerAt: parsed.answerAt,
					...(parsed.entryId === undefined ? {} : { entryId: parsed.entryId }),
				}),
		copyText,
	};
}

function findMessageRow(
	target: EventTarget | null,
	conversation: string,
): { readonly row: HTMLElement; readonly kind: "user" | "answer" } | undefined {
	if (!(target instanceof Element)) return undefined;
	const row = target.closest<HTMLElement>("[data-row-key]");
	if (row === null) return undefined;
	const transcript = row.closest("[data-transcript]");
	if (transcript === null || transcript.getAttribute("data-transcript") !== conversation) return undefined;
	if (row.querySelector("[data-transcript-user]") !== null) return { row, kind: "user" };
	if (row.querySelector('[data-transcript-answer="final"]') !== null) return { row, kind: "answer" };
	return undefined;
}

function isInsideToolbar(target: EventTarget | null): boolean {
	return target instanceof Element && target.closest(`[${TOOLBAR_ATTR}]`) !== null;
}

/** Zero-footprint overlay rendering the floating hover/long-press message toolbar for this conversation. */
export function MessageToolbar({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const session = where.session;
	const conversation = where.conversation;
	const hold = useHeld(SideChats, session === undefined ? undefined : { session }, STATE_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const canSend = held?.can.send;
	const side = useSessionSide();
	const openConversation = useOpenConversation();

	const [active, setActive] = useState<ActiveMessage | undefined>(undefined);
	const activeRef = useRef<ActiveMessage | undefined>(undefined);
	activeRef.current = active;

	const latest = useRef({ conversation, canSend, action, side, openConversation });
	latest.current = { conversation, canSend, action, side, openConversation };

	useEffect(() => {
		setActive(undefined);
		if (conversation === undefined) return;
		let hideTimer: number | undefined;
		let pressTimer: number | undefined;
		let pressOrigin: { readonly x: number; readonly y: number } | undefined;

		const cancelHide = () => {
			if (hideTimer !== undefined) {
				window.clearTimeout(hideTimer);
				hideTimer = undefined;
			}
		};
		const scheduleHide = () => {
			cancelHide();
			hideTimer = window.setTimeout(() => {
				hideTimer = undefined;
				setActive(undefined);
			}, HIDE_DELAY_MS);
		};
		const clearPress = () => {
			if (pressTimer !== undefined) {
				window.clearTimeout(pressTimer);
				pressTimer = undefined;
			}
			pressOrigin = undefined;
		};

		const onPointerOver = (event: PointerEvent) => {
			if (event.pointerType === "touch") return;
			if (isInsideToolbar(event.target)) {
				cancelHide();
				return;
			}
			const hit = findMessageRow(event.target, conversation);
			if (hit === undefined) {
				if (activeRef.current !== undefined) scheduleHide();
				return;
			}
			cancelHide();
			const next = describeRow(hit.row, hit.kind);
			if (next === undefined) return;
			setActive((prev) =>
				prev !== undefined && prev.key === next.key && prev.top === next.top && prev.left === next.left
					? prev
					: next,
			);
		};

		const onPointerOut = (event: PointerEvent) => {
			if (event.pointerType === "touch") return;
			if (event.relatedTarget === null && activeRef.current !== undefined) scheduleHide();
		};

		const onPointerDown = (event: PointerEvent) => {
			if (event.pointerType !== "touch") return;
			if (isInsideToolbar(event.target)) return;
			clearPress();
			const hit = findMessageRow(event.target, conversation);
			if (hit === undefined) {
				if (activeRef.current !== undefined) setActive(undefined);
				return;
			}
			pressOrigin = { x: event.clientX, y: event.clientY };
			pressTimer = window.setTimeout(() => {
				pressTimer = undefined;
				const next = describeRow(hit.row, hit.kind);
				if (next !== undefined) setActive(next);
			}, LONG_PRESS_MS);
		};

		const onPointerMove = (event: PointerEvent) => {
			if (pressTimer === undefined || pressOrigin === undefined) return;
			if (Math.hypot(event.clientX - pressOrigin.x, event.clientY - pressOrigin.y) > 10) clearPress();
		};

		const hideNow = () => {
			clearPress();
			cancelHide();
			setActive(undefined);
		};

		document.addEventListener("pointerover", onPointerOver);
		document.addEventListener("pointerout", onPointerOut);
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("pointermove", onPointerMove, { passive: true });
		document.addEventListener("pointerup", clearPress);
		document.addEventListener("pointercancel", clearPress);
		window.addEventListener("scroll", hideNow, true);
		window.addEventListener("resize", hideNow);
		return () => {
			clearPress();
			cancelHide();
			document.removeEventListener("pointerover", onPointerOver);
			document.removeEventListener("pointerout", onPointerOut);
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("pointermove", onPointerMove);
			document.removeEventListener("pointerup", clearPress);
			document.removeEventListener("pointercancel", clearPress);
			window.removeEventListener("scroll", hideNow, true);
			window.removeEventListener("resize", hideNow);
		};
	}, [conversation]);

	const forkFromMessage = useCallback(async () => {
		const current = activeRef.current;
		const { conversation: from, canSend: send } = latest.current;
		if (current === undefined || from === undefined || send === undefined) return;
		const input =
			current.entryId !== undefined
				? { from, entry: current.entryId as unknown as EntryId }
				: current.kind === "answer" && current.answerAt !== undefined
					? { from, answerAt: current.answerAt }
					: undefined;
		if (input === undefined) return;
		const result = await latest.current.action.run((ctx) => send.create(input, ctx));
		if (result.kind !== "done") return;
		setActive(undefined);
		const { side: sideArea, openConversation: fallbackOpen } = latest.current;
		if (sideArea !== undefined) sideArea.open(SubagentPane, result.value.conversation as ConversationKey);
		else fallbackOpen?.(result.value.conversation as ConversationKey);
	}, []);

	if (active === undefined) return null;
	const copyLabel = t("copy");
	const copiedLabel = t("copied");
	const forkLabel = action.error ?? t("forkFromHere");

	return createPortal(
		<div
			aria-label={t("toolbarLabel")}
			className={styles.toolbar}
			data-side-chat-toolbar=""
			role="toolbar"
			style={{ top: `${active.top}px`, left: `${active.left}px` }}
		>
			{active.timeLabel === undefined ? null : (
				<time className={styles.time} dateTime={active.timeDateTime}>
					{active.timeLabel}
				</time>
			)}
			<CopyButton
				aria-label={copyLabel}
				copiedLabel={copiedLabel}
				density="compact"
				hierarchy="tertiary"
				value={() => active.copyText}
			/>
			{canSend === undefined ? null : (
				<IconButton
					aria-label={forkLabel}
					data-side-chat-fork=""
					density="compact"
					disabled={action.pending}
					hierarchy="tertiary"
					onClick={() => void forkFromMessage()}
					title={forkLabel}
				>
					<CallSplitIcon />
				</IconButton>
			)}
		</div>,
		document.body,
	);
}
