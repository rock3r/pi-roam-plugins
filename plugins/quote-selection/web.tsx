// Web facet for quote selection: mounts the floating Quote pill for transcript selections
// and registers the "Quote selected text" command.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { quoteSelectionPlugin } from "./plugin.ts";
import { QuoteSelectedText, QuoteSelection } from "./quote-selection.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	command(self, QuoteSelectedText);
	composerPart(self, {
		slot: "below",
		part: quoteSelectionPlugin.id("quote"),
		component: QuoteSelection,
	});
});
