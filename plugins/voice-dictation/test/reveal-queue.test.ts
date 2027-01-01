// Tests for the word-by-word reveal queue that smooths streamed dictation deltas.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RevealQueue } from "../reveal-queue.ts";

describe("RevealQueue", () => {
	it("splits deltas into words and reveals them in order", () => {
		const queue = new RevealQueue();
		queue.enqueue("hello world ");
		assert.equal(queue.size, 2);
		assert.equal(queue.empty, false);
		assert.equal(queue.revealNext(), "hello ");
		assert.equal(queue.revealNext(), "world ");
		assert.equal(queue.empty, true);
		assert.equal(queue.revealNext(), "");
	});

	it("spans several deltas, keeping words apart at the boundaries", () => {
		const queue = new RevealQueue();
		queue.enqueue("the quick brown");
		queue.enqueue(" fox jumps");
		assert.equal(queue.flushAll(), "the quick brown fox jumps");
		assert.equal(queue.empty, true);
	});

	it("leaves leading whitespace to the composer and drops blank fragments", () => {
		const queue = new RevealQueue();
		queue.enqueue("   one");
		assert.deepEqual([queue.revealNext()], ["one"]);
	});

	it("keeps punctuation attached to its word", () => {
		const queue = new RevealQueue();
		queue.enqueue("stop. go!");
		assert.equal(queue.flushAll(), "stop. go!");
	});
});
