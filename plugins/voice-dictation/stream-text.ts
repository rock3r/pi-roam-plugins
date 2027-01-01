// Stable-prefix folding for streamed dictation: turns successive whole-recording transcripts into
// word-aligned deltas that a composer can append while the person is still speaking. Each snapshot
// re-transcribes the whole recording, so the tail may still change; only the run of words that a
// snapshot agrees on with the one before it is handed to the composer, cut at a word boundary so
// appended text never splits a word.

/** Normalizes a full-transcript snapshot: single-spaced and trimmed, so snapshots diff like with like. */
export function normalizeTranscript(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

/** Length of the longest common prefix of `a` and `b`, in UTF-16 units. */
export function commonPrefixLength(a: string, b: string): number {
	const max = Math.min(a.length, b.length);
	let i = 0;
	while (i < max && a[i] === b[i]) i += 1;
	return i;
}

/** Index just past the last space within `text[0, limit)` (a word-aligned cut), or 0 when none. */
function wordCut(text: string, limit: number): number {
	const lastSpace = text.lastIndexOf(" ", Math.min(limit, text.length) - 1);
	return lastSpace + 1;
}

/**
 * Folds successive whole-transcript snapshots of a growing recording into append-only deltas.
 * A word is emitted only once a snapshot shows it followed by a space (a word still in flux is
 * held back), and a snapshot that revises already-emitted words waits instead of contradicting
 * what the composer already shows. `finish` flushes what is left once recording has stopped.
 */
export class StreamedTranscript {
	/** What has been handed to the composer so far (always whole words, space-ended). */
	private emitted = "";

	/** Whether any text was already handed to the composer. */
	get started(): boolean {
		return this.emitted !== "";
	}

	/**
	 * Folds one snapshot in; returns the text to insert now ("" when nothing new is stable).
	 * The returned text always starts at a word boundary: `emitted` ends at a space by construction.
	 */
	push(full: string): string {
		const next = normalizeTranscript(full);
		if (next === "") return "";
		if (!next.startsWith(this.emitted)) {
			// The tail was revised: only emit past the last word boundary that still matches, and
			// only when that is beyond what was already emitted; otherwise wait for it to settle.
			const settled = wordCut(next, commonPrefixLength(this.emitted, next));
			if (settled <= this.emitted.length) return "";
		}
		const cut = wordCut(next, next.length);
		if (cut <= this.emitted.length) return "";
		const delta = next.slice(this.emitted.length, cut);
		this.emitted = next.slice(0, cut);
		return delta;
	}

	/**
	 * Flushes the remaining text for the final, complete transcript ("" when everything was
	 * already emitted). When earlier words were revised mid-dictation, emits from the last word
	 * boundary that still matches: best effort — what is in the composer cannot be taken back.
	 */
	finish(full: string): string {
		const next = normalizeTranscript(full);
		if (next.startsWith(this.emitted)) return next.slice(this.emitted.length);
		const settled = wordCut(next, commonPrefixLength(this.emitted, next));
		return next.slice(settled);
	}
}
