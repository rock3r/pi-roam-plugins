// Worker facet for side-chats: contributes the anchor task and the side-conversation policy section to the
// session harness, tracks side chats for the current session, and serves the `SideChats` contract (creating
// forked sub-conversations and sending a side chat's answer back into the main conversation).

import {
	AssistantEntry,
	type Ctx,
	contribute,
	defineFacet,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	until,
	untilAborted,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess, defineExtension } from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	HeldThings,
	type Holding,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { type CreateSideChat, type SideChatInfo, SideChats } from "./contract.ts";
import { messages } from "./messages.ts";
import { sideChatsPlugin } from "./plugin.ts";
import {
	chooseSideChatName,
	forkPointOf,
	formatSideChatToMain,
	MAIN_NAME,
	SideChatAnchor,
	type SideChatRecord,
	SideChatsDoc,
	sideChatSection,
} from "./policy.ts";

/** Snapshot of the session's side chats and main conversation served to pages and handlers. */
export type SideChatStateValue = {
	readonly main: ConversationKey | null;
	readonly chats: SideChatInfo[];
};

const SideChatStateRegistry = sideChatsPlugin.registry<SideChatStateValue, SideChatStateValue>("state", {
	version: 1,
});

const EMPTY_STATE: SideChatStateValue = { main: null, chats: [] };

function infoOf(record: SideChatRecord): SideChatInfo {
	return {
		conversation: record.conversation as ConversationKey,
		name: record.name,
		from: record.from as ConversationKey,
		forkedAt: record.forkedAt,
	};
}

function snapshotOf(doc: { readonly chats: Readonly<Record<string, SideChatRecord>> }): SideChatInfo[] {
	return Object.values(doc.chats)
		.sort((a, b) => a.createdAt - b.createdAt || a.forkedAt - b.forkedAt)
		.map(infoOf);
}

function isSideChatError(error: unknown): error is { readonly message: string } {
	return error instanceof Error;
}

export default defineFacet((host, _self) => {
	// Shared per-worker refresh hook set by the state contribution below; handlers call it after mutating the doc.
	let refreshChats: ((open: OpenHarness, ctx: Ctx<PiRoamPrincipal>) => Promise<void>) | undefined;

	// 1. The harness extension: anchor task definition + Codex-style side-chat policy section.
	contribute(host, sideChatsPlugin.id("extension"), (own) => {
		own.contribute(HarnessPlugins, [
			defineExtension({
				name: sideChatsPlugin.id("worker"),
				tasks: [SideChatAnchor],
				sections: [sideChatSection()],
			}),
		]);
	});

	// 2. Shared state (main conversation + side-chat list), kept in sync with the session harness and doc.
	contribute(host, sideChatsPlugin.id("state"), (own) => {
		const settings = own.registry(SessionSettings);
		const harness = own.registry(SessionHarness);
		const main = own.writable<ConversationKey | null>(null);
		const chats = own.writable<SideChatInfo[]>([]);

		const sync = async (open: OpenHarness, ctx: Ctx<PiRoamPrincipal>) => {
			const records = await open.durable.commit(async (tx) => {
				const doc = await tx.doc(SideChatsDoc);
				return snapshotOf(doc);
			}, ctx);
			chats.set([...records]);
		};
		refreshChats = sync;

		own.on(settings, ({ value }) => {
			if (value?.known) main.set(value.main);
			else if (value === null) main.set(null);
		});
		own.on(harness, async ({ value }, ctx) => {
			if (value === undefined) return;
			try {
				await sync(value, ctx);
			} catch {
				// Harness closing or session ended: nothing to sync.
			}
		});
		own.onLive(async (ctx) => {
			try {
				const known = await until(settings, (value) => value !== undefined, ctx);
				if (known?.known) main.set(known.main);
				const open = await until(harness, (value) => value !== undefined, ctx);
				if (open !== undefined) await sync(open, ctx);
				await untilAborted(ctx);
			} catch {
				// Context aborted on worker teardown.
			}
		});

		own.contribute(
			SideChatStateRegistry,
			own.derive([main, chats], ([m, c]) => ({ main: m, chats: c })),
		);
	});

	host.serve(SideChatStateRegistry, { compose: (table) => table[0]?.value ?? EMPTY_STATE });

	// 3. The `SideChats` remote contract served on this session's worker.
	host.serve(
		SideChats,
		(_params, _principal, _admitted, own) => {
			const harness = own.registry(SessionHarness);
			const settings = own.registry(SessionSettings);
			const held = own.registry(HeldThings);
			const state = own.registry(SideChatStateRegistry);

			const openHarness = async (ctx: Ctx<PiRoamPrincipal>): Promise<OpenHarness> => {
				const value = await until(harness, (found) => found !== undefined, ctx);
				if (value === undefined) throw invalid("args", "side-chats: no session harness here");
				if (value.closing)
					throw invalid("args", "side-chats: this session ended", { message: messages.message("ended") });
				return value;
			};

			const knownSettings = async (ctx: Ctx<PiRoamPrincipal>) => {
				const value = await until(settings, (found) => found !== undefined, ctx);
				if (value === undefined || value === null || !value.known) {
					throw invalid("args", "side-chats: this session ended", { message: messages.message("ended") });
				}
				if (value.ended)
					throw invalid("args", "side-chats: this session ended", { message: messages.message("ended") });
				return value;
			};

			const create = async (input: CreateSideChat, ctx: Ctx<PiRoamPrincipal>): Promise<SideChatInfo> => {
				const open = await openHarness(ctx);
				const known = await knownSettings(ctx);
				const mainKey = known.main;
				const fromKey = input.from ?? mainKey;
				const fromId = conversationId(fromKey);
				const usedNames = new Set<string>([MAIN_NAME]);
				for (const entry of known.conversations.values()) {
					if (entry.name !== undefined && entry.archived !== true) usedNames.add(entry.name);
				}

				let made: { readonly anchor: number; readonly record: SideChatRecord };
				try {
					made = (await open.durable.commit(async (tx) => {
						const parent = await tx.conversation(fromId);
						if (parent === undefined) {
							throw invalid("args", "side-chats: nothing to fork yet", {
								message: messages.message("nothingToFork"),
							});
						}
						const at = await forkPointOf(tx, fromId, input, (kind) => kind === AssistantEntry.kind).catch(
							(error: unknown) => {
								if (isSideChatError(error)) {
									throw invalid("args", error.message, { message: messages.message("nothingToFork") });
								}
								throw error;
							},
						);
						if (at === undefined) {
							throw invalid("args", "side-chats: nothing to fork yet", {
								message: messages.message("nothingToFork"),
							});
						}
						const doc = await tx.doc(SideChatsDoc);
						for (const existing of Object.values(doc.chats)) usedNames.add(existing.name);
						const name = chooseSideChatName(input.name, usedNames);
						const anchor = await tx.createTask(SideChatAnchor, null, {
							ownership: { kind: "conversation" },
							conversationId: fromId,
							background: true,
						});
						const child = await tx.forkConversation(fromId, at as never, {
							ownership: { kind: "task", taskId: anchor },
						});
						const key = conversationKey(child.id);
						const record: SideChatRecord = {
							conversation: key,
							name,
							from: fromKey,
							forkedAt: at,
							createdAt: Date.now(),
						};
						doc.chats[String(child.id)] = record;
						return { anchor, record };
					}, ctx)) as { anchor: number; record: SideChatRecord };
				} catch (error) {
					if (error instanceof Error && error.message.startsWith("side-chats:")) {
						throw invalid("args", error.message, { message: messages.message("nothingToFork") });
					}
					throw error;
				}

				// Register as a subagent on the session's agent thing using the worker's own held agent reference.
				const holding = (await until(held, (value) => value !== undefined && value !== null, ctx)) as
					| Holding
					| undefined;
				const agent = withTicks(holding?.agent, "spawn");
				if (agent === undefined) {
					await open.durable.abortTask(made.anchor as never, ctx).catch(() => undefined);
					throw forbidden("side-chats: this session's agent cannot create side chats");
				}
				try {
					await agent.addAgent(
						{
							conversation: made.record.conversation as ConversationKey,
							name: made.record.name,
							forkedAt: made.record.forkedAt as never,
						},
						ctx,
					);
				} catch (error) {
					// Never leave an unregistered fork behind: abort its anchor and remove the record.
					await open.durable.abortTask(made.anchor as never, ctx).catch(() => undefined);
					await open.durable
						.commit(async (tx) => {
							const doc = await tx.doc(SideChatsDoc);
							delete doc.chats[String(conversationId(made.record.conversation as ConversationKey))];
						}, ctx)
						.catch(() => undefined);
					throw error;
				}

				await refreshChats?.(open, ctx).catch(() => undefined);
				return infoOf(made.record);
			};

			const sendToMain = async (
				{ from, text }: { readonly from: ConversationKey; readonly text?: string },
				ctx: Ctx<PiRoamPrincipal>,
			): Promise<null> => {
				const principal = ctx.principal;
				if (principal?.kind !== "person") {
					throw forbidden("side-chats: only a person sends a side chat to main");
				}
				const open = await openHarness(ctx);
				const known = await knownSettings(ctx);
				const mainKey = known.main;
				if (from === mainKey) {
					throw invalid("args", "side-chats: the main conversation is not a side chat");
				}
				const fromId = conversationId(from);
				let body = text?.trim();
				if (body === undefined || body === "") {
					const conv = await open.durable.conversation(fromId, ctx);
					if (conv === undefined) throw invalid("args", "side-chats: no such side chat");
					body = await latestAnswerText(conv, ctx);
				}
				if (body === undefined || body === "") {
					throw invalid("args", "side-chats: the side chat has no answer yet", {
						message: messages.message("noAnswerYet"),
					});
				}
				const doc = await open.durable.snapshot(SideChatsDoc, ctx);
				const record = doc?.chats[String(fromId)];
				const messageText = formatSideChatToMain(record?.name ?? from, body);
				await open.submit(
					mainKey,
					{
						text: messageText,
						requestId: `side-chats:${from}:${uuidv7()}`,
						author: {
							kind: "person",
							person: principal.person,
							name: principal.name,
						},
						whenBusy: "followUp",
					},
					ctx,
				);
				return null;
			};

			return {
				main: () => own.derive([state], ([value]) => value.main),
				chats: () => own.derive([state], ([value]) => [...value.chats]),
				create,
				sendToMain,
			};
		},
		{ admit: admitBySessionAccess(SideChats) },
	);
});

/** Newest final answer's text in `conversation`, or `undefined` when it has none. */
async function latestAnswerText(
	conversation: {
		entries(
			query: { readonly order?: "ascending" | "descending" },
			limit: number,
			cursor: unknown,
			context: Ctx<PiRoamPrincipal>,
		): Promise<{ readonly items: readonly unknown[]; readonly next?: unknown }>;
	},
	ctx: Ctx<PiRoamPrincipal>,
): Promise<string | undefined> {
	let cursor: unknown;
	for (let pageNo = 0; pageNo < 10; pageNo += 1) {
		const page = await conversation.entries({ order: "descending" }, 100, cursor, ctx);
		for (const item of page.items) {
			const entry = item as Parameters<typeof AssistantEntry.is>[0];
			if (!AssistantEntry.is(entry)) continue;
			const message = entry.model?.[0];
			if (message?.role !== "assistant") continue;
			const parts = message.content.flatMap((part) => (part.type === "text" ? [part.text] : []));
			const body = parts.join("").trim();
			if (body !== "") return body;
		}
		if (page.next === undefined) break;
		cursor = page.next;
	}
	return undefined;
}
