// User-facing strings for the quote selection plugin.

import { quoteSelectionPlugin } from "./plugin.ts";

export const messages = quoteSelectionPlugin.messages({
	en: {
		quote: "Quote",
		quoteSelection: "Quote selected text (Alt+R)",
		commandTitle: "Quote selected text",
	},
});
