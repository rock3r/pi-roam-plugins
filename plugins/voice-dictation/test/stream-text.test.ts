// Tests for streamed dictation's stable-prefix folding (whole-snapshot transcripts → word-aligned deltas).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { commonPrefixLength, normalizeTranscript, StreamedTranscript } from "../stream-text.ts";

describe("normalizeTranscript", () => {
	it("collapses whitespace and trims", () => {
		assert.equal(normalizeTranscript("  Hello   Pi Roam.\n"), "Hello Pi Roam.");
		assert.equal(normalizeTranscript("   "), "");
	});
});

describe("commonPrefixLength", () => {
	it("measures the shared prefix", () => {
		assert.equal(commonPrefixLength("hello world", "hello word"), 9); // "l" vs "d" diverges
		assert.equal(commonPrefixLength("hello", "jello"), 0);
		assert.equal(commonPrefixLength("", "hello"), 0);
	});
});

describe("StreamedTranscript", () => {
	it("emits whole words only once two snapshots agree, holding the in-flight word back", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("hello"), ""); // first snapshot: fewer than three words, all held
		assert.equal(stream.started, false);
		assert.equal(stream.push("hello world today"), "hello "); // first snapshot holds its last two words
		assert.equal(stream.started, true);
		assert.equal(stream.push("hello world today and"), "world today ");
		assert.equal(stream.push("hello world today and"), ""); // unchanged snapshot emits nothing
	});

	it("does not emit an early misheard word that the next snapshot corrects", () => {
		const stream = new StreamedTranscript();
		// The real Cohere stream from short audio: "formal" is revised to "thermal" on the next tick.
		assert.equal(stream.push("Their formal behavior"), "Their "); // last two words held back
		assert.equal(stream.push("Their thermal behavior is not as steady as."), "");
		assert.equal(
			stream.push("Their thermal behavior is not as steady as large caves on."),
			"thermal behavior is not as steady as ",
		);
		assert.equal(
			stream.push("Their thermal behavior is not as steady as large caves on Earth that often make."),
			"large caves on ",
		);
	});

	it("keeps streaming after a revision reaches already-shown words instead of stalling", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("Their formal behavior is"), "Their formal ");
		assert.equal(stream.push("Their formal behavior is steady"), "behavior is "); // now agreed by two snapshots
		// A later snapshot revises "formal" — too late to take back; the stream realigns and carries on.
		const revised = "Their thermal behavior is steady and calm.";
		assert.equal(stream.push(revised), ""); // first disagreeing snapshot: waits to settle
		assert.equal(
			stream.push("Their thermal behavior is steady and calm indoors."),
			"thermal behavior is steady and calm ",
		);
		assert.equal(stream.finish("Their thermal behavior is steady and calm indoors."), "indoors.");
	});

	it("flushes the remainder on finish, including the held-back word", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("hello world today and"), "hello world ");
		assert.equal(stream.push("hello world today and more"), "today and ");
		assert.equal(stream.finish("hello world today and more"), "more");
	});

	it("finish on an unpushed stream emits the whole transcript", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.finish("only at the end"), "only at the end");
	});

	it("finish is idempotent: a second finish emits nothing", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.finish("done here"), "done here");
		assert.equal(stream.finish("done here"), "");
	});

	it("waits when a snapshot revises already-emitted words, then resumes word-aligned", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("hello world one"), "hello ");
		assert.equal(stream.push("hello world one today"), "world one ");
		assert.equal(stream.push("jello world one today"), ""); // revision: waits for the next snapshot to settle
		assert.equal(stream.push("jello world one today again"), "jello world one today ");
	});

	it("resumes emitting when the revision reaches a word boundary beyond emitted", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("the quick"), "");
		// Only words two snapshots agree on land; "brown fox" wait for the next snapshot.
		assert.equal(stream.push("the quick brown fox"), "the quick ");
		assert.equal(stream.push("the quick brown fox jumps"), "brown fox ");
	});

	it("ignores empty snapshots", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("   "), "");
		assert.equal(stream.started, false);
		assert.equal(stream.finish("now something"), "now something");
	});

	it("normalizes whitespace so diffing never splits on formatting", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("one  two three\n"), "one ");
		assert.equal(stream.push(" one two three four "), "two three ");
		assert.equal(stream.finish("one two three four"), "four");
	});

	it("keeps punctuation attached to its word", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("stop. go"), "");
		assert.equal(stream.push("stop. go!"), "stop. ");
		assert.equal(stream.finish("stop. go!"), "go!");
	});
});
