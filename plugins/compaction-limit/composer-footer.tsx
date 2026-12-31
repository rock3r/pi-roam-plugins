// Replaces the session composer's footer to fold the compaction cap into the existing context window indicator:
// the context figure's meter, trigger and popover measure against the plugin's effective cap, and the context popover
// gains a note saying that rock3r.compaction-limit overrides the model window (never a second figure).

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import type { ComposerFooterViewProps } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	cloneElement,
	isValidElement,
	type ReactElement,
	type ReactNode,
	useEffect,
	useId,
	useMemo,
	useRef,
} from "react";
import styles from "./composer-footer.module.css";
import { CompactionLimitConfig } from "./contract.ts";
import { type CompactionPolicy, effectiveLimit, formatTokens, type LimitRule, type ModelIdentity } from "./limit.ts";

const POLICY_READ = ["policy"] as const;
const CHOICE_READ = ["model"] as const;

/** What the transcript passes its figures element: the conversation, its model and its context window. */
type FigureElementProps = {
	readonly session?: SessionId;
	readonly conversation?: ConversationKey;
	readonly size?: number | null;
};

type FiguresMeta = {
	readonly element: ReactElement<{ readonly size?: number | null }> | undefined;
	readonly session: SessionId | undefined;
	readonly conversation: ConversationKey | undefined;
};

function figuresMeta(figures: ReactNode): FiguresMeta {
	if (!isValidElement(figures)) return { element: undefined, session: undefined, conversation: undefined };
	const props = figures.props as FigureElementProps;
	return {
		element: figures as ReactElement<{ readonly size?: number | null }>,
		session: props.session,
		conversation: props.conversation,
	};
}

function ruleLabel(rule: LimitRule): string {
	if (rule.source === "model") return `Model override (${formatTokens(rule.limit)})`;
	if (rule.source === "family" && rule.family !== null) {
		const family = rule.family === "anthropic" ? "Anthropic" : rule.family === "gemini" ? "Gemini" : "OpenAI";
		return `${family} family (${formatTokens(rule.limit)})`;
	}
	return `Default for unlisted models (${formatTokens(rule.limit)})`;
}

/** The composer footer with the built-in figures, its context indicator capped by the plugin where one applies. */
export function CompactionComposerFooter(props: ComposerFooterViewProps) {
	const meta = figuresMeta(props.figures);
	const { session, conversation } = meta;
	const policyHold = useHeld(CompactionLimitConfig, {}, POLICY_READ);
	const choiceHold = useHeld(
		ConversationChoice,
		session !== undefined && conversation !== undefined ? { session, conversation } : undefined,
		CHOICE_READ,
	);
	const offerings = useSessionModels(session, "own");

	const policy: CompactionPolicy | undefined =
		policyHold.kind === "ready" ? (policyHold.held.data.policy as CompactionPolicy) : undefined;
	const rows = offerings.kind === "ready" ? offerings.rows : undefined;
	const choice = choiceHold.kind === "ready" ? choiceHold.held.data.model : undefined;
	// The same provider type the worker classifies with: the picker row's provider name can be overridden (for example by the
	// provider bridge), and must not change which family the meter shows.
	const providerHold = useHeld(
		ModelProvider.contract,
		session !== undefined && choice !== undefined && choice !== null
			? { workspace: session, thing: choice.provider }
			: undefined,
		["info"] as const,
	);
	const providerType = providerHold.kind === "ready" ? providerHold.held.data.info.providerType : undefined;

	const effective = useMemo(() => {
		if (policy === undefined || rows === undefined || choice === undefined || choice === null) return undefined;
		const row = rows.find((each) => each.provider === choice.provider);
		const model = row?.models.find((each) => each.model === choice.model);
		if (row === undefined || model === undefined) return undefined;
		const identity: ModelIdentity = {
			provider: row.provider,
			providerType: providerType ?? row.providerName,
			model: model.model,
			contextWindow: model.contextWindow,
		};
		return { model, identity, limit: effectiveLimit(policy, identity) };
	}, [policy, rows, choice, providerType]);

	const overridden = effective?.limit.overridden === true ? effective : undefined;
	const noteCap = overridden === undefined ? "" : formatTokens(overridden.limit.cap);
	const noteWindow = overridden === undefined ? "" : formatTokens(overridden.identity.contextWindow);
	const noteReserve = overridden === undefined ? "" : formatTokens(overridden.limit.reserveTokens);
	const noteRule = overridden === undefined ? "" : ruleLabel(overridden.limit.rule);
	const noteModel = overridden === undefined ? "" : overridden.model.name || overridden.model.model;
	const noteKey = overridden === undefined ? "" : [noteModel, noteCap, noteWindow, noteReserve, noteRule].join("|");

	// The built-in context figure (meter, trigger text, popover) measures against this size: use the effective
	// compaction cap where the plugin overrides the model window.
	const figures =
		overridden !== undefined && meta.element !== undefined
			? cloneElement(meta.element, { size: overridden.limit.cap })
			: props.figures;

	const wrapRef = useRef<HTMLSpanElement>(null);
	const ownedNote = useRef<HTMLElement | undefined>(undefined);
	const owner = useId();

	// The built-in context detail has no extension point of its own: while our context figure's popover is open, put a
	// note inside it saying the cap comes from the plugin. One per open popover; removed when it closes or we unmount.
	useEffect(() => {
		const removeOwned = () => {
			ownedNote.current?.remove();
			ownedNote.current = undefined;
		};
		if (noteKey === "") {
			removeOwned();
			return;
		}
		const host = wrapRef.current;
		if (host === null) return;
		const sync = () => {
			const trigger = host.querySelector<HTMLElement>('[data-figure="context"]');
			if (trigger === null || !trigger.hasAttribute("data-popup-open")) {
				removeOwned();
				return;
			}
			const popup = document.querySelector<HTMLElement>('[data-figure-detail="context"]');
			if (popup === null) {
				removeOwned();
				return;
			}
			if (ownedNote.current === undefined || ownedNote.current.parentElement !== popup) {
				removeOwned();
				const note = document.createElement("div");
				note.className = styles.contextNote;
				note.dataset.compactionContextNote = "";
				note.dataset.compactionOwner = owner;
				popup.append(note);
				ownedNote.current = note;
			}
			const note = ownedNote.current;
			if (note.dataset.compactionKey === noteKey) return;
			const head = document.createElement("span");
			head.className = styles.contextNoteHead;
			const label = document.createElement("span");
			label.textContent = "Compaction limit";
			const cap = document.createElement("span");
			cap.textContent = noteCap;
			head.append(label, cap);
			const body = document.createElement("span");
			body.className = styles.contextNoteBody;
			body.textContent = `Overridden by plugin rock3r.compaction-limit · model window ${noteWindow}`;
			const detail = document.createElement("span");
			detail.className = styles.contextNoteDetail;
			detail.textContent = `${noteRule} · reserve ${noteReserve} tokens`;
			note.replaceChildren(head, body, detail);
			note.dataset.compactionKey = noteKey;
		};
		const observer = new MutationObserver((records) => {
			const note = ownedNote.current;
			if (note !== undefined && records.every((record) => record.target === note || note.contains(record.target)))
				return;
			sync();
		});
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["data-popup-open"],
		});
		sync();
		return () => {
			observer.disconnect();
			removeOwned();
		};
	}, [noteKey, noteCap, noteWindow, noteReserve, noteRule, owner]);

	return (
		<props.BuiltIn
			{...props}
			figures={
				<span className={styles.figuresWrap} ref={wrapRef}>
					{figures}
				</span>
			}
		/>
	);
}
