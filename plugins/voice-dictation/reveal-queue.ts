// Smooths streamed dictation deltas into a word-by-word reveal: ticks return several words at once,
// but a composer reads better when they appear at typing pace instead of in bursts.

/**
 * A queue of words waiting to be inserted, in order. Words keep their trailing space so the
 * composer's dictation-aware spacing joins them naturally.
 */
export class RevealQueue {
	private words: string[] = [];

	/** How many words are still waiting. */
	get size(): number {
		return this.words.length;
	}

	/** Whether nothing is waiting. */
	get empty(): boolean {
		return this.words.length === 0;
	}

	/** Splits `delta` into words and appends them, keeping any space that joins it to the words before. */
	enqueue(delta: string): void {
		const fragments = delta.match(/\s*\S+\s*/g) ?? [];
		for (let i = 0; i < fragments.length; i += 1) {
			const raw = fragments[i];
			if (raw === undefined) continue;
			// A fragment leading an empty queue hands its leading whitespace to the composer's spacing;
			// later fragments keep it, so a delta starting mid-sentence joins the words before it.
			const fragment = this.words.length === 0 && i === 0 ? raw.replace(/^\s+/, "") : raw;
			if (fragment.trim() !== "") this.words.push(fragment);
		}
	}

	/** Takes the next word ("" when nothing is waiting). */
	revealNext(): string {
		return this.words.shift() ?? "";
	}

	/** Takes everything still waiting, joined as one text. */
	flushAll(): string {
		const rest = this.words.join("");
		this.words = [];
		return rest;
	}
}
