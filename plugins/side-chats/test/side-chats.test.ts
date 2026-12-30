// Tests for side-chats pure helpers: row-key parsing, name selection, and main-thread formatting.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chooseSideChatName, formatSideChatToMain, MAIN_NAME, SIDE_CHAT_POLICY } from "../policy.ts";
import { parseRowKey } from "../row-key.ts";

describe("parseRowKey", () => {
	it("parses user entry rows", () => {
		assert.deepEqual(parseRowKey("e:42"), { kind: "user", entryId: 42 });
	});

	it("parses answer rows with and without duplicate entry suffix", () => {
		assert.deepEqual(parseRowKey("a:1730000000000"), { kind: "answer", answerAt: 1730000000000 });
		assert.deepEqual(parseRowKey("a:1730000000000:99"), {
			kind: "answer",
			answerAt: 1730000000000,
			entryId: 99,
		});
	});

	it("rejects unrelated or malformed keys", () => {
		assert.equal(parseRowKey("x:1"), undefined);
		assert.equal(parseRowKey("a:notanumber"), undefined);
		assert.equal(parseRowKey("e:abc"), undefined);
	});
});

describe("chooseSideChatName", () => {
	it("honors an unused explicit name and skips reserved names", () => {
		assert.equal(chooseSideChatName("Debug session", new Set()), "Debug session");
		assert.equal(chooseSideChatName(MAIN_NAME, new Set()), "Side chat 1");
	});

	it("picks the next free numbered side chat name", () => {
		assert.equal(chooseSideChatName(undefined, new Set(["Side chat 1"])), "Side chat 2");
		assert.equal(chooseSideChatName(undefined, new Set(["Side chat 1", "Side chat 2"])), "Side chat 3");
		assert.equal(chooseSideChatName("Side chat 1", new Set(["Side chat 1"])), "Side chat 2");
	});
});

describe("formatSideChatToMain", () => {
	it("formats the side chat name and trims body", () => {
		assert.equal(
			formatSideChatToMain("Side chat 1", "  Found the bug.  "),
			'From side chat "Side chat 1":\n\nFound the bug.',
		);
	});
});

describe("SIDE_CHAT_POLICY", () => {
	it("states reference-only inherited history, no sub-agents, and non-mutating default", () => {
		assert.match(SIDE_CHAT_POLICY, /side conversation/i);
		assert.match(SIDE_CHAT_POLICY, /reference context only/i);
		assert.match(SIDE_CHAT_POLICY, /Sub-agents are off-limits/i);
		assert.match(SIDE_CHAT_POLICY, /Do not modify files/i);
	});
});
