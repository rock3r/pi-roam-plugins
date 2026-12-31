// Web facet for connection-banner: registers the page-hold banner and its texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { ConnectionBanner } from "./connection-banner.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, ConnectionBanner);
});
