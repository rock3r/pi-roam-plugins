// In-memory registry of the exact Markdown source of rendered answers, keyed by the answer's row key
// (`a:<timestamp>`), so the message toolbar's Copy button copies clean Markdown synchronously.

const answerMarkdowns = new Map<string, string>();
const MAX_ENTRIES = 400;

/** Remembers the exact Markdown source of answer `key`. */
export function rememberAnswerMarkdown(key: string, markdown: string): void {
	if (answerMarkdowns.has(key)) answerMarkdowns.delete(key);
	answerMarkdowns.set(key, markdown);
	while (answerMarkdowns.size > MAX_ENTRIES) {
		const oldest = answerMarkdowns.keys().next().value;
		if (oldest === undefined) break;
		answerMarkdowns.delete(oldest);
	}
}

/** Looks up the Markdown source for an answer row key (also tolerating `a:<timestamp>:<entryId>` duplicate keys). */
export function answerMarkdownOf(rowKey: string): string | undefined {
	const exact = answerMarkdowns.get(rowKey);
	if (exact !== undefined) return exact;
	const parts = rowKey.split(":");
	if (parts.length >= 3 && parts[0] === "a") {
		return answerMarkdowns.get(`${parts[0]}:${parts[1]}`);
	}
	return undefined;
}
