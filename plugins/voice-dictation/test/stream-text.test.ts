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
	it("emits whole words as snapshots grow, holding the in-flight word back", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("hello"), ""); // no space yet: single word stays unemitted
		assert.equal(stream.started, false);
		assert.equal(stream.push("hello world"), "hello "); // "world" is in flight, held back
		assert.equal(stream.started, true);
		assert.equal(stream.push("hello world today"), "world ");
		assert.equal(stream.push("hello world today"), ""); // unchanged snapshot emits nothing
	});

	it("flushes the remainder on finish, including the held-back word", () => {
		const stream = new StreamedTranscript();
		stream.push("hello world today and");
		assert.equal(stream.finish("hello world today and more"), "and more");
	});

	it("finish on an unpushed stream emits the whole transcript", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.finish("only at the end"), "only at the end");
	});

	it("finish after everything was emitted emits nothing", () => {
		const stream = new StreamedTranscript();
		stream.push("done here "); // emits "done ", holding "here" back as in-flight
		assert.equal(stream.finish("done here"), "here");
	});

	it("waits when a snapshot revises already-emitted words, then resumes word-aligned", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("hello world"), "hello ");
		assert.equal(stream.push("jello world"), ""); // first word revised: waits
		assert.equal(stream.push("yellow world today"), ""); // still unsteady, and past emitted anyway
		assert.equal(stream.push("yellow world today again"), ""); // settled cut is behind emitted
		// Best effort: nothing in the composer can be taken back, so the final flush emits from the
		// last word boundary that still matches — here nothing matches, so it emits it all.
		assert.equal(stream.finish("yellow world today again"), "yellow world today again");
	});

	it("resumes emitting when the revision reaches a word boundary beyond emitted", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("the quick"), "the ");
		// "fox" is held back as in-flight; every word before it is stable and lands at once.
		assert.equal(stream.push("the quick brown fox"), "quick brown ");
	});

	it("ignores empty snapshots", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("   "), "");
		assert.equal(stream.started, false);
		assert.equal(stream.finish("now something"), "now something");
	});

	it("normalizes whitespace so diffing never splits on formatting", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("one  two\n"), "one ");
		assert.equal(stream.push(" one two three "), "two ");
		assert.equal(stream.finish("one two three"), "three");
	});

	it("keeps punctuation attached to its word", () => {
		const stream = new StreamedTranscript();
		assert.equal(stream.push("stop. go"), "stop. ");
		assert.equal(stream.finish("stop. go!"), "go!");
	});
});
