// Pure parsing of transcript row keys into their message type and identifiers.

/** Parsed transcript row key. */
export type ParsedRowKey =
	| { readonly kind: "user"; readonly entryId: number }
	| { readonly kind: "answer"; readonly answerAt: number; readonly entryId?: number };

/**
 * Parses a transcript row's `data-row-key`:
 * - `e:<entryId>`: a user prompt / entry row (its entry id).
 * - `a:<timestamp>` or `a:<timestamp>:<entryId>`: an answer row (its message timestamp and optional entry id).
 */
export function parseRowKey(key: string): ParsedRowKey | undefined {
	if (key.startsWith("e:")) {
		const entryId = Number(key.slice(2));
		return Number.isSafeInteger(entryId) && entryId > 0 ? { kind: "user", entryId } : undefined;
	}
	if (key.startsWith("a:")) {
		const parts = key.split(":");
		const answerAt = Number(parts[1]);
		if (!Number.isFinite(answerAt)) return undefined;
		if (parts[2] !== undefined) {
			const entryId = Number(parts[2]);
			return Number.isSafeInteger(entryId) && entryId > 0
				? { kind: "answer", answerAt, entryId }
				: { kind: "answer", answerAt };
		}
		return { kind: "answer", answerAt };
	}
	return undefined;
}
