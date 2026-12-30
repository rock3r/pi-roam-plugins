// Floating "Quote" action for text selected inside a session's transcript timeline.
// Mounted as a zero-footprint composer part (`slot: "below"`), matching selections inside
// `[data-transcript="<conversation>"]` to the composer for that conversation.

import { Composer } from "@earendil-works/elanor-react";
import { type Command, createPortal, ReplyIcon, useCommand, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { messages } from "./messages.ts";
import { quoteSelectionPlugin } from "./plugin.ts";
import { extractRangeMarkdown, formatBlockquote } from "./quote-markdown.ts";
import styles from "./quote-selection.module.css";

type SelectionPopup = {
	readonly top: number;
	readonly left: number;
	readonly markdown: string;
};

const PILL_HEIGHT = 32;
const PILL_GAP = 8;
const VIEWPORT_MARGIN = 56;

/** Command palette / bindable shortcut (`Alt+R`) to quote the currently selected transcript text. */
export const QuoteSelectedText: Command = {
	id: quoteSelectionPlugin.id("quote"),
	title: messages.message("commandTitle"),
	icon: ReplyIcon,
	keys: ["alt+r"],
};

function elementOf(node: Node | null): Element | null {
	if (node === null) return null;
	return node.nodeType === 1 ? (node as Element) : node.parentElement;
}

function isEditableOrComposer(element: Element | null): boolean {
	if (element === null) return false;
	return element.closest("[data-composer], input, textarea, [contenteditable='true'], [contenteditable='']") !== null;
}

/** Returns the transcript selection's popup geometry + Markdown when it belongs to `conversation`. */
function readTranscriptSelection(conversation: string): SelectionPopup | undefined {
	// On touch-only devices the system selection toolbar (Chrome, Safari, Android) owns selected text; don't fight it.
	if (window.matchMedia?.("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches) {
		return undefined;
	}
	const selection = window.getSelection();
	if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return undefined;

	const range = selection.getRangeAt(0);
	const startEl = elementOf(range.startContainer);
	const endEl = elementOf(range.endContainer);
	if (startEl === null || endEl === null) return undefined;
	if (isEditableOrComposer(startEl) || isEditableOrComposer(endEl)) return undefined;

	const startTranscript = startEl.closest("[data-transcript]");
	const endTranscript = endEl.closest("[data-transcript]");
	if (startTranscript === null || startTranscript !== endTranscript) return undefined;
	if (startTranscript.getAttribute("data-transcript") !== conversation) return undefined;

	const markdown = extractRangeMarkdown(range);
	if (markdown.trim() === "") return undefined;

	const rect = range.getBoundingClientRect();
	const fallbackRect = rect.width === 0 && rect.height === 0 ? range.getClientRects()[0] : rect;
	if (fallbackRect === undefined || (fallbackRect.width === 0 && fallbackRect.height === 0)) return undefined;

	// If the selection is scrolled out of the viewport, don't show a floating pill.
	if (fallbackRect.bottom < 0 || fallbackRect.top > window.innerHeight) return undefined;

	const aboveTop = fallbackRect.top - PILL_HEIGHT - PILL_GAP;
	const top =
		aboveTop >= 8 ? aboveTop : Math.min(window.innerHeight - PILL_HEIGHT - 8, fallbackRect.bottom + PILL_GAP);
	const rawLeft = fallbackRect.left + fallbackRect.width / 2;
	const left = Math.max(VIEWPORT_MARGIN, Math.min(window.innerWidth - VIEWPORT_MARGIN, rawLeft));

	return { top, left, markdown };
}

/** Listens for transcript text selections belonging to this composer's conversation and renders a floating Quote pill. */
export function QuoteSelection({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const actions = Composer.useActions();
	const conversation = where.conversation;
	const [popup, setPopup] = useState<SelectionPopup | undefined>(undefined);

	const latestActionsRef = useRef(actions);
	const latestPopupRef = useRef(popup);
	latestActionsRef.current = actions;
	latestPopupRef.current = popup;

	const refresh = useCallback(() => {
		if (conversation === undefined) {
			setPopup(undefined);
			return;
		}
		setPopup(readTranscriptSelection(conversation));
	}, [conversation]);

	useEffect(() => {
		if (conversation === undefined) {
			setPopup(undefined);
			return;
		}
		let frame = 0;
		const schedule = () => {
			if (frame !== 0) window.cancelAnimationFrame(frame);
			frame = window.requestAnimationFrame(() => {
				frame = 0;
				refresh();
			});
		};
		const clearOnScroll = () => {
			if (latestPopupRef.current !== undefined) schedule();
		};
		document.addEventListener("selectionchange", schedule);
		document.addEventListener("mouseup", schedule);
		document.addEventListener("keyup", schedule);
		window.addEventListener("scroll", clearOnScroll, true);
		window.addEventListener("resize", schedule);
		return () => {
			if (frame !== 0) window.cancelAnimationFrame(frame);
			document.removeEventListener("selectionchange", schedule);
			document.removeEventListener("mouseup", schedule);
			document.removeEventListener("keyup", schedule);
			window.removeEventListener("scroll", clearOnScroll, true);
			window.removeEventListener("resize", schedule);
		};
	}, [conversation, refresh]);

	const quoteNow = useCallback(() => {
		if (conversation === undefined) return;
		const active = latestPopupRef.current ?? readTranscriptSelection(conversation);
		if (active === undefined) return;
		const quoted = formatBlockquote(active.markdown);
		if (quoted === "") return;
		window.getSelection()?.removeAllRanges();
		setPopup(undefined);
		latestActionsRef.current.insert(quoted, { startLine: true });
		latestActionsRef.current.focus({ at: "caret" });
	}, [conversation]);

	useCommand(QuoteSelectedText, popup === undefined ? undefined : quoteNow);

	const keepSelection = useCallback((event: MouseEvent<HTMLButtonElement>) => {
		event.preventDefault();
	}, []);

	if (popup === undefined) return null;

	return createPortal(
		<div
			className={styles.floating}
			data-quote-selection-popup=""
			style={{ top: `${Math.round(popup.top)}px`, left: `${Math.round(popup.left)}px` }}
		>
			<button
				aria-label={t("quoteSelection")}
				className={styles.button}
				data-quote-selection-button=""
				onClick={quoteNow}
				onMouseDown={keepSelection}
				title={t("quoteSelection")}
				type="button"
			>
				<span aria-hidden="true" className={styles.icon}>
					<ReplyIcon />
				</span>
				<span>{t("quote")}</span>
			</button>
		</div>,
		document.body,
	);
}
