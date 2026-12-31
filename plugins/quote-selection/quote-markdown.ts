// Converts a selected text snippet (or DOM Range inside a transcript message) into a clean
// Markdown blockquote that Pi Roam's transcript parser renders as a native quote block.

/** Normalizes line endings and wraps `markdown` as a Markdown blockquote followed by a blank line. */
export function formatBlockquote(markdown: string): string {
	const normalized = markdown
		.replace(/\r\n?/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
	if (normalized === "") return "";
	const quoted = normalized
		.split("\n")
		.map((line) => (line === "" ? ">" : `> ${line}`))
		.join("\n");
	return `${quoted}\n\n`;
}

/** Picks a backtick fence longer than any backtick run inside `code`. */
export function fenceFor(code: string): string {
	let longest = 2;
	for (const match of code.matchAll(/`+/g)) {
		if (match[0].length > longest) longest = match[0].length;
	}
	return "`".repeat(longest + 1);
}

/** Wraps `code` in a Markdown code fence with optional language hint. */
export function fencedCodeBlock(code: string, language?: string): string {
	const trimmed = code.replace(/^\n+|\n+$/g, "");
	const fence = fenceFor(trimmed);
	const info = language?.trim() ?? "";
	return `${fence}${info}\n${trimmed}\n${fence}`;
}

/** Wraps `code` in an inline Markdown code span safe against embedded backticks. */
export function inlineCodeSpan(code: string): string {
	let longest = 0;
	for (const match of code.matchAll(/`+/g)) {
		if (match[0].length > longest) longest = match[0].length;
	}
	const ticks = "`".repeat(longest + 1);
	const pad = code.startsWith("`") || code.endsWith("`") ? " " : "";
	return `${ticks}${pad}${code}${pad}${ticks}`;
}

/** Extracts a language name from a `<code>` element's class list (`language-ts`, `lang-go`, etc.). */
function codeLanguageOf(element: Element | null): string | undefined {
	if (element === null) return undefined;
	for (const cls of element.classList) {
		const match = /^(?:language|lang)-([a-z0-9_+#.-]+)$/i.exec(cls);
		if (match?.[1] !== undefined) return match[1].toLowerCase();
	}
	const dataLang = element.getAttribute("data-language") ?? element.getAttribute("data-lang");
	return dataLang?.trim() || undefined;
}

/** Walks a cloned DOM fragment from a Range and serializes it to clean Markdown. */
function serializeFragment(node: Node): string {
	if (node.nodeType === 3) {
		return node.textContent ?? "";
	}
	if (node.nodeType !== 1 && node.nodeType !== 11) {
		return "";
	}
	if (node.nodeType === 1) {
		const el = node as Element;
		const tag = el.tagName.toLowerCase();

		if (tag === "br") return "\n";
		if (tag === "hr") return "\n---\n";
		if (tag === "svg" || el.getAttribute("aria-hidden") === "true" || el.getAttribute("data-file-chip") === "path") {
			return "";
		}
		// Inline mention chips render as `<button data-mention-copy>` (or links/spans): keep their label,
		// unlike interactive controls (Copy, Retry, Stop) whose words are not part of the message.
		if (tag === "button") {
			return el.hasAttribute("data-mention-copy") ? serializeChildren(el) : "";
		}
		if (tag === "pre") {
			const codeEl = el.querySelector("code");
			const text = (codeEl ?? el).textContent ?? "";
			const lang = codeLanguageOf(codeEl) ?? codeLanguageOf(el);
			return `\n\n${fencedCodeBlock(text, lang)}\n\n`;
		}
		if (tag === "code") {
			const text = el.textContent ?? "";
			return text.includes("\n") ? `\n\n${fencedCodeBlock(text, codeLanguageOf(el))}\n\n` : inlineCodeSpan(text);
		}
		if (tag === "li") {
			const body = serializeChildren(el).trim().replace(/\n/g, "\n  ");
			return body === "" ? "" : `- ${body}\n`;
		}
		if (tag === "ul" || tag === "ol") {
			return `\n${serializeChildren(el)}\n`;
		}
		if (tag === "p" || tag === "div" || tag === "blockquote" || /^h[1-6]$/.test(tag)) {
			const body = serializeChildren(el);
			if (body.trim() === "") return "";
			return `\n\n${body}\n\n`;
		}
	}
	return serializeChildren(node);
}

function serializeChildren(node: Node): string {
	let out = "";
	for (const child of node.childNodes) {
		out += serializeFragment(child);
	}
	return out;
}

/**
 * Extracts Markdown from a browser `Range` inside a transcript message:
 * - If the entire selection sits inside a single `<pre>` block, preserves it as a fenced code block.
 * - Otherwise serializes the range's DOM fragment (preserving inline code, fenced blocks, lists, and paragraphs),
 *   falling back to `range.toString()`.
 */
export function extractRangeMarkdown(range: Range): string {
	const ancestor =
		range.commonAncestorContainer.nodeType === 1
			? (range.commonAncestorContainer as Element)
			: range.commonAncestorContainer.parentElement;

	const enclosingPre = ancestor?.closest("pre") ?? null;
	if (enclosingPre !== null) {
		const raw = range.toString();
		if (raw.trim() === "") return "";
		const codeEl = ancestor?.closest("code") ?? enclosingPre.querySelector("code");
		return fencedCodeBlock(raw, codeLanguageOf(codeEl) ?? codeLanguageOf(enclosingPre));
	}

	const enclosingInlineCode = ancestor?.closest("code") ?? null;
	if (enclosingInlineCode !== null) {
		const raw = range.toString();
		return raw.trim() === "" ? "" : inlineCodeSpan(raw);
	}

	const fragment = range.cloneContents();
	const serialized = serializeFragment(fragment)
		.replace(/\r\n?/g, "\n")
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();

	if (serialized !== "") return serialized;
	return range.toString().trim();
}
