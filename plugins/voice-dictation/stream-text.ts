// Stable-prefix folding for streamed dictation: turns successive whole-recording transcripts into
// word-aligned deltas that a composer can append while the person is still speaking. Each snapshot
// re-transcribes the whole recording, so both the tail and sometimes an earlier word still change
// between snapshots; only words that two snapshots agree on are handed to the composer, cut at a
// word boundary so appended text never splits a word.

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

/**
 * Index just past the last word boundary within `text[0, limit)`: a space ending a confirmed word,
 * including a space right at `limit` when the shared prefix stops at the end of that word. 0 when
 * there is no complete word in the confirmed range.
 */
function wordCut(text: string, limit: number): number {
	const max = Math.min(limit, text.length);
	const end = max < text.length && text[max] === " " ? max + 1 : max;
	const lastSpace = text.lastIndexOf(" ", end - 1);
	return lastSpace + 1;
}

/**
 * Folds successive whole-transcript snapshots of a growing recording into append-only deltas.
 * Words are emitted only once two snapshots agree on them and they end at a word boundary (a word
 * still in flux is held back). If a later snapshot revises words already shown, the composer cannot
 * take them back: the stream aligns at the last agreeing word boundary and carries on, so the rest
 * still arrives live instead of stalling until Stop. `finish` flushes what is left once recording
 * has stopped.
 */
export class StreamedTranscript {
	/** The normalized transcript prefix accounted for so far (may differ from what was inserted after a revision). */
	private seen = "";

	/** The last non-empty snapshot, for agreeing on stable words with the next one. */
	private previous = "";

	/** Whether any text was already handed to the composer. */
	private hasInserted = false;

	/** Whether any text was already handed to the composer. */
	get started(): boolean {
		return this.hasInserted;
	}

	/**
	 * Folds one snapshot in; returns the text to insert now ("" when nothing new is stable).
	 * The returned text starts at a word boundary relative to the transcript already accounted for.
	 */
	push(full: string): string {
		const next = normalizeTranscript(full);
		if (next === "") return "";
		const previous = this.previous;
		this.previous = next;
		if (previous === "") {
			// First snapshot: keep its last two words unconfirmed, so an early mishearing in the tail
			// (the part still in flux) never reaches the composer; longer prefixes can land at once.
			const words = next.split(" ");
			if (words.length <= 2) return "";
			return this.advance(next, `${words.slice(0, -2).join(" ")} `);
		}
		const stable = next.slice(0, wordCut(next, commonPrefixLength(previous, next)));
		if (stable === "") return "";
		return this.advance(next, stable);
	}

	/**
	 * Flushes the remaining text for the final, complete transcript ("" when everything was
	 * already emitted). When earlier words were revised mid-dictation, emits from the last word
	 * boundary that still matches: best effort — what is in the composer cannot be taken back.
	 */
	finish(full: string): string {
		const next = normalizeTranscript(full);
		if (next === "") return "";
		return this.advance(next, next);
	}

	/** Appends the part of `target` (a stable prefix of `next`, or all of it on finish) not yet accounted for. */
	private advance(next: string, target: string): string {
		if (!target.startsWith(this.seen)) {
			// A revision reached behind words we already account for: align at the last word boundary
			// still shared with the new transcript, then carry on from there.
			this.seen = next.slice(0, wordCut(next, commonPrefixLength(this.seen, next)));
			if (!target.startsWith(this.seen)) return "";
		}
		if (target.length <= this.seen.length) return "";
		const delta = target.slice(this.seen.length);
		this.seen = target;
		this.hasInserted = true;
		return delta;
	}
}
