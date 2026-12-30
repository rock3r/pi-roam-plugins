// Tests for Markdown blockquote and code-fence formatting in quote-selection.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fencedCodeBlock, fenceFor, formatBlockquote, inlineCodeSpan } from "../quote-markdown.ts";

describe("formatBlockquote", () => {
	it("prefixes single-line and multi-line text with > and adds trailing blank line", () => {
		assert.equal(formatBlockquote("Hello world"), "> Hello world\n\n");
		assert.equal(formatBlockquote("Line one\n\nLine two"), "> Line one\n>\n> Line two\n\n");
	});

	it("returns empty string for whitespace-only input", () => {
		assert.equal(formatBlockquote("   \n\t  "), "");
	});

	it("collapses runs of 3+ newlines", () => {
		assert.equal(formatBlockquote("a\n\n\n\nb"), "> a\n>\n> b\n\n");
	});
});

describe("code formatting helpers", () => {
	it("picks a fence longer than any embedded backticks", () => {
		assert.equal(fenceFor("const x = 1;"), "```");
		assert.equal(fenceFor("```ts\ncode\n```"), "````");
	});

	it("formats fenced code blocks with optional language", () => {
		assert.equal(fencedCodeBlock("const x = 1;", "ts"), "```ts\nconst x = 1;\n```");
		assert.equal(formatBlockquote(fencedCodeBlock("const x = 1;", "ts")), "> ```ts\n> const x = 1;\n> ```\n\n");
	});

	it("wraps inline code safely when backticks are present", () => {
		assert.equal(inlineCodeSpan("foo"), "`foo`");
		assert.equal(inlineCodeSpan("a `b` c"), "``a `b` c``");
		assert.equal(inlineCodeSpan("`leading`"), "`` `leading` ``");
	});
});
