// Web facet for compaction-limit: replaces the session composer's footer to fold the compaction cap into the existing
// context window indicator (its meter, trigger and popover), never adding a second figure.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Components, componentOf } from "@earendil-works/pi-roam/v1/web";
import { ComposerFooterView } from "@earendil-works/pi-roam/v1/web/transcript";
import { CompactionComposerFooter } from "./composer-footer.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Components, [componentOf(ComposerFooterView, CompactionComposerFooter, { replaces: true })]);
});
