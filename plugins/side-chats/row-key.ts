// Pure parsing of transcript prompt row keys into their entry id.

/**
 * Parses a user prompt row's `data-row-key` (`e:<entryId>`) into its entry id, or `undefined` for any other row.
 */
export function parsePromptRowKey(key: string): number | undefined {
	if (!key.startsWith("e:")) return undefined;
	const entryId = Number(key.slice(2));
	return Number.isSafeInteger(entryId) && entryId > 0 ? entryId : undefined;
}
