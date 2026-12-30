// Side-chat Durable primitives: the session document naming side chats, the anchor task that owns each
// forked conversation, the Codex-style side-conversation system section, and pure helpers.

import { defineDoc, defineTask, section, type Tx } from "@earendil-works/pi-roam/v1/worker";

/** The main subagent name reserved by Pi Roam; side chats never take it. */
export const MAIN_NAME = "main";

/** One recorded side chat in `SideChatsDoc`. */
export type SideChatRecord = {
	readonly conversation: string;
	readonly name: string;
	readonly from: string;
	readonly forkedAt: number;
	readonly createdAt: number;
};

/** Value of `SideChatsDoc`. */
export type SideChatsDocValue = { chats: Record<string, SideChatRecord> };

/**
 * Session-scoped document recording every forked side chat (its conversation key, name, parent, fork entry).
 * Not forked (session scope) so side chats never copy it into nested forks.
 */
export const SideChatsDoc = defineDoc<SideChatsDocValue>({
	kind: "rock3r.side-chats.chats",
	version: 1,
	scope: "session",
	initial: () => ({ chats: {} }),
	checkpointWhen: () => true,
});

/**
 * Background task that owns a side chat's forked conversation (the same anchor pattern Pi Roam's subagents use:
 * the anchor stays `completing` while the child conversation has work, keeping it alive across turns).
 */
export const SideChatAnchor = defineTask<null, { phase: "done" }, null>({
	name: "rock3r.side-chats.anchor",
	version: 1,
	initial: () => ({ phase: "done" }),
	phases: {
		done: (_anchor, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context),
	},
	abort: (_anchor, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

/**
 * Codex-style side-conversation policy injected as a system section ONLY in conversations listed in `SideChatsDoc`.
 * Inherited history before the fork point is reference context; mutations and sub-agents are off-limits unless asked.
 */
export const SIDE_CHAT_POLICY = [
	"You are in a side conversation, not the main thread.",
	"",
	"Everything inherited from the parent conversation (the history before the fork point) is reference context only. " +
		"It is not your active task. Do not continue, execute, or complete any plan, tool call, edit, or request that " +
		"appears only in inherited history.",
	"",
	"Only messages submitted in this side conversation are active instructions. Answer questions and do lightweight, " +
		"non-mutating exploration (reading files, searching, running read-only checks) without disrupting the main thread.",
	"",
	"Sub-agents are off-limits in this side conversation: do not spawn, message, or interact with sub-agents.",
	"",
	"Do not modify files, source, git state, permissions, configuration, or workspace state unless the user explicitly " +
		"asks for that mutation in this side conversation. If they do, keep it minimal and local to the request.",
].join("\n");

/** Builds the prompt section that injects `SIDE_CHAT_POLICY` only for conversations recorded as side chats. */
export function sideChatSection() {
	return section("side-chat", async ({ conversationId, read }, context) => {
		const doc = await read.snapshot(SideChatsDoc, context);
		const record = doc?.chats[String(conversationId)];
		return record === undefined ? undefined : SIDE_CHAT_POLICY;
	});
}

/** Picks a unique side-chat name (`Side chat N`), honoring an explicit requested name when unused. */
export function chooseSideChatName(requested: string | undefined, used: ReadonlySet<string>): string {
	const trimmed = requested?.trim();
	if (trimmed !== undefined && trimmed !== "" && trimmed !== MAIN_NAME && !used.has(trimmed)) {
		return trimmed;
	}
	let n = 1;
	while (used.has(`Side chat ${n}`)) n += 1;
	return `Side chat ${n}`;
}

/** Formats a side chat's answer for submission into the main conversation. */
export function formatSideChatToMain(sideChatName: string, body: string): string {
	return `From side chat "${sideChatName}":\n\n${body.trim()}`;
}

/** Resolves the entry a side chat should fork at, honoring `entry`, `answerAt`, or defaulting to the latest entry. */
export async function forkPointOf(
	tx: Tx,
	parent: number,
	input: { readonly entry?: number; readonly answerAt?: number },
	isAssistantKind: (kind: string) => boolean,
): Promise<number | undefined> {
	if (input.entry !== undefined) {
		const record = await tx.entry(input.entry as never);
		if (record === undefined || record.conversationId !== parent) {
			throw new Error("side-chats: that message is not part of this conversation");
		}
		return input.entry;
	}
	if (input.answerAt !== undefined) {
		let cursor: unknown;
		for (let pageNo = 0; pageNo < 10; pageNo += 1) {
			const page = await tx.scanEntries(
				{ conversationId: parent as never, order: "descending" },
				100,
				cursor as never,
			);
			for (const record of page.items) {
				if (!isAssistantKind(record.kind)) continue;
				const message = record.model?.[0] as { readonly timestamp?: number } | undefined;
				if (message?.timestamp === input.answerAt) return record.id;
			}
			if (page.next === undefined) break;
			cursor = page.next;
		}
		throw new Error("side-chats: that answer is no longer in the conversation");
	}
	return tx.latestEntryId(parent as never);
}
