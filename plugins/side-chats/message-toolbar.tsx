// On-hover (mouse) and on-long-press (touch) mini toolbar under user prompts in a transcript:
// shows when the prompt was sent, a Copy action (copies the prompt text), and a Fork action that creates a new
// side chat forked at that prompt. Answers already have their own Copy/Quote/time foot, so this toolbar is
// prompts-only, and it is only shown while the prompt sits inside the visible transcript scroller bounds so it
// never overlaps the composer or anything outside the timeline.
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
import styles from "./message-toolbar.module.css";
import { messages } from "./messages.ts";
import { parsePromptRowKey } from "./row-key.ts";

const STATE_READ = ["main", "chats"] as const;
const TOOLBAR_ATTR = "data-side-chat-toolbar";
const LONG_PRESS_MS = 450;
const HIDE_DELAY_MS = 200;
const TOOLBAR_GAP = 6;
const TOOLBAR_HEIGHT = 30;
const TOOLBAR_WIDTH_ESTIMATE = 200;

type ActivePrompt = {
	readonly key: string;
	readonly entryId: number;
	readonly top: number;
	readonly left: number;
	readonly timeLabel?: string;
	readonly timeDateTime?: string;
	readonly copyText: string;
};

/** The grey prompt bubble inside a user message root (the direct child that holds the time), falling back to the first child. */
function promptBubbleOf(root: HTMLElement): HTMLElement {
	for (const child of root.children) {
		if (child instanceof HTMLElement && child.querySelector("time") !== null) return child;
	}
	return root.firstElementChild instanceof HTMLElement ? root.firstElementChild : root;
}

function promptTextOf(bubble: HTMLElement): string {
	const clone = bubble.cloneNode(true) as HTMLElement;
	for (const node of clone.querySelectorAll("time, button, svg, [data-transcript-actions], [role='status']")) {
		node.remove();
	}
	return (clone.textContent ?? "").trim();
}

/** The visible bounds of the transcript scroller holding `row`, or `undefined` when none is found. */
function timelineBoundsOf(row: HTMLElement): DOMRect | undefined {
	const transcript = row.closest("[data-transcript]");
	let current: HTMLElement | null = row.parentElement;
	while (current !== null) {
		const overflowY = window.getComputedStyle(current).overflowY;
		if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
			return current.getBoundingClientRect();
		}
		if (current === transcript) break;
		current = current.parentElement;
	}
	return transcript instanceof HTMLElement ? transcript.getBoundingClientRect() : undefined;
}

function describePrompt(row: HTMLElement): ActivePrompt | undefined {
	const key = row.getAttribute("data-row-key");
	if (key === null) return undefined;
	const entryId = parsePromptRowKey(key);
	if (entryId === undefined) return undefined;
	if (row.querySelector("[data-transcript-user]") === null) return undefined;

	const root = row.querySelector<HTMLElement>("[data-transcript-user]");
	if (root === null) return undefined;
	const bubble = promptBubbleOf(root);
	const copyText = promptTextOf(bubble);
	const timeEl = bubble.querySelector("time") ?? row.querySelector("time");
	const timeLabel = timeEl?.textContent?.trim() || undefined;
	const timeDateTime = timeEl?.getAttribute("datetime") ?? undefined;

	const bubbleRect = bubble.getBoundingClientRect();
	const bounds = timelineBoundsOf(row);
	if (bounds === undefined) return undefined;
	// Only while the prompt bubble is inside the visible timeline scroller (not scrolled under the composer or above the top).
	if (bubbleRect.bottom <= bounds.top || bubbleRect.top >= bounds.bottom) return undefined;
	if (bubbleRect.top < bounds.top || bubbleRect.bottom > bounds.bottom) return undefined;

	// Align with the prompt's grey bubble: below it if there is room inside the timeline bounds, else above it,
	// else don't show it at all (never overlap the composer).
	const below = bubbleRect.bottom + TOOLBAR_GAP;
	const above = bubbleRect.top - TOOLBAR_GAP - TOOLBAR_HEIGHT;
	let top: number;
	if (below + TOOLBAR_HEIGHT <= bounds.bottom) top = below;
	else if (above >= bounds.top) top = above;
	else return undefined;

	const minLeft = Math.max(8, bounds.left + 4);
	const maxLeft = Math.max(minLeft, Math.min(window.innerWidth, bounds.right) - TOOLBAR_WIDTH_ESTIMATE - 4);
	const left = Math.max(minLeft, Math.min(maxLeft, bubbleRect.left));

	return {
		key,
		entryId,
		top,
		left,
		...(timeLabel === undefined ? {} : { timeLabel }),
		...(timeDateTime === null ? {} : { timeDateTime }),
		copyText,
	};
}

function findPromptRow(target: EventTarget | null, conversation: string): HTMLElement | undefined {
	if (!(target instanceof Element)) return undefined;
	const row = target.closest<HTMLElement>("[data-row-key]");
	if (row === null) return undefined;
	const transcript = row.closest("[data-transcript]");
	if (transcript === null || transcript.getAttribute("data-transcript") !== conversation) return undefined;
	if (row.querySelector("[data-transcript-user]") === null) return undefined;
	return row;
}

function isInsideToolbar(target: EventTarget | null): boolean {
	return target instanceof Element && target.closest(`[${TOOLBAR_ATTR}]`) !== null;
}

/** Zero-footprint overlay rendering the floating hover/long-press prompt toolbar for this conversation. */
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

	const [active, setActive] = useState<ActivePrompt | undefined>(undefined);
	const activeRef = useRef<ActivePrompt | undefined>(undefined);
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
			const row = findPromptRow(event.target, conversation);
			if (row === undefined) {
				if (activeRef.current !== undefined) scheduleHide();
				return;
			}
			cancelHide();
			const next = describePrompt(row);
			if (next === undefined) {
				if (activeRef.current !== undefined) scheduleHide();
				return;
			}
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
			const row = findPromptRow(event.target, conversation);
			if (row === undefined) {
				if (activeRef.current !== undefined) setActive(undefined);
				return;
			}
			pressOrigin = { x: event.clientX, y: event.clientY };
			pressTimer = window.setTimeout(() => {
				pressTimer = undefined;
				const next = describePrompt(row);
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

	const forkFromPrompt = useCallback(async () => {
		const current = activeRef.current;
		const { conversation: from, canSend: send } = latest.current;
		if (current === undefined || from === undefined || send === undefined) return;
		const result = await latest.current.action.run((ctx) =>
			send.create({ from, entry: current.entryId as unknown as EntryId }, ctx),
		);
		if (result.kind !== "done") return;
		setActive(undefined);
		const { side: sideArea, openConversation: fallbackOpen } = latest.current;
		if (sideArea !== undefined) sideArea.open(SubagentPane, result.value.conversation as ConversationKey);
		else fallbackOpen?.(result.value.conversation as ConversationKey);
	}, []);

	if (active === undefined) return null;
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
				aria-label={t("copy")}
				copiedLabel={t("copied")}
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
					onClick={() => void forkFromPrompt()}
					title={forkLabel}
				>
					<CallSplitIcon />
				</IconButton>
			)}
		</div>,
		document.body,
	);
}
