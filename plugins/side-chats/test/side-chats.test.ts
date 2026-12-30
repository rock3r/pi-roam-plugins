// Tests for side-chats pure helpers: prompt row-key parsing, name selection, and main-thread formatting.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chooseSideChatName, formatSideChatToMain, MAIN_NAME, SIDE_CHAT_POLICY } from "../policy.ts";
import { parsePromptRowKey } from "../row-key.ts";

describe("parsePromptRowKey", () => {
	it("parses user prompt entry rows", () => {
		assert.equal(parsePromptRowKey("e:42"), 42);
	});

	it("rejects answer rows and unrelated keys", () => {
		assert.equal(parsePromptRowKey("a:1730000000000"), undefined);
		assert.equal(parsePromptRowKey("a:1730000000000:99"), undefined);
		assert.equal(parsePromptRowKey("x:1"), undefined);
		assert.equal(parsePromptRowKey("e:abc"), undefined);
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
	it("states reference-only inherited history and non-mutating default without banning sub-agents", () => {
		assert.match(SIDE_CHAT_POLICY, /side conversation/i);
		assert.match(SIDE_CHAT_POLICY, /reference context only/i);
		assert.match(SIDE_CHAT_POLICY, /Do not modify files/i);
		assert.doesNotMatch(SIDE_CHAT_POLICY, /off-limits/i);
	});
});
