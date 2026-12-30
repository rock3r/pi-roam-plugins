// Contract for side chats: a per-session worker remote contract listing forked side chats and main,
// creating new side chats from the latest entry or a specific message, and sending a side chat's answer to main.

import type { EntryId } from "@earendil-works/pi-durable";
import {
	arr,
	int,
	method,
	nul,
	num,
	obj,
	opt,
	Session,
	type SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { sideChatsPlugin } from "./plugin.ts";

/** One forked side chat in a session. */
export const SideChatInfo = obj({
	conversation: str<ConversationKey>({ min: 1, max: 20 }),
	name: str({ min: 1, max: 200 }),
	from: str<ConversationKey>({ min: 1, max: 20 }),
	forkedAt: int({ min: 1 }),
});
export type SideChatInfo = Static<typeof SideChatInfo>;

/** Input to create a forked side chat from a conversation or a specific message. */
export const CreateSideChat = obj({
	from: opt(str<ConversationKey>({ min: 1, max: 20 })),
	entry: opt(int<EntryId>({ min: 1 })),
	answerAt: opt(num()),
	name: opt(str({ min: 1, max: 200 })),
});
export type CreateSideChat = Static<typeof CreateSideChat>;

/** Input to send a side chat's answer (or explicit text) back to the session's main conversation. */
export const SendSideChatToMain = obj({
	from: str<ConversationKey>({ min: 1, max: 20 }),
	text: opt(str({ min: 1, max: 100_000 })),
});
export type SendSideChatToMain = Static<typeof SendSideChatToMain>;

/** Side chats served on a session's worker, admitted through the caller's access on the session's agent thing. */
export const SideChats = sideChatsPlugin.remote("side-chats", {
	version: 1,
	params: { session: str<SessionId>({ min: 1 }) },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {
		main: union([str<ConversationKey>({ min: 1, max: 20 }), nul()]),
		chats: arr(SideChatInfo),
	},
	methods: {
		create: method(CreateSideChat, SideChatInfo),
		sendToMain: method(SendSideChatToMain, nul()),
	},
	ticks: {
		read: { gives: ["main", "chats"] },
		send: { gives: ["create", "sendToMain"] },
	},
});
