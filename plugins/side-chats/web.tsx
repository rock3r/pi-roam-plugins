// Web facet for side chats: adds the composer controls (New side chat / Send last answer to main),
// registers the command, and mounts the hover/long-press prompt toolbar in the composer's `below` slot.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { NewSideChatCommand, SideChatControls } from "./composer-controls.tsx";
import { MessageToolbar } from "./message-toolbar.tsx";
import { messages } from "./messages.ts";
import { sideChatsPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	command(self, NewSideChatCommand);
	composerPart(self, {
		slot: "controls",
		part: sideChatsPlugin.id("controls"),
		component: SideChatControls,
	});
	composerPart(self, {
		slot: "below",
		part: sideChatsPlugin.id("toolbar"),
		component: MessageToolbar,
	});
});
