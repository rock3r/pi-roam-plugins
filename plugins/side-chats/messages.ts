// User-facing strings for the side chats plugin.

import { sideChatsPlugin } from "./plugin.ts";

export const messages = sideChatsPlugin.messages({
	en: {
		newSideChat: "New side chat",
		forkCurrent: "Fork this conversation into a side chat",
		sendToMain: "Send last answer to main",
		sentToMain: "Sent to main",
		copy: "Copy",
		copied: "Copied",
		forkFromHere: "Fork side chat from here",
		toolbarLabel: "Message actions",
		noAnswerYet: "The side chat has no answer to send yet.",
		nothingToFork: "Nothing to fork yet. Send a message first.",
		ended: "This session has ended.",
	},
});
