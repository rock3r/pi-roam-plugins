// Web facet for side chats: registers the AnswerFoot replacement that caches exact Markdown for Copy,
// adds the composer controls (New side chat / Send last answer to main), registers the command, and mounts
// the hover/long-press message toolbar in the composer's `below` slot.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, command, componentOf } from "@earendil-works/pi-roam/v1/web";
import { AnswerFoot, type AnswerFootProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { NewSideChatCommand, SideChatControls } from "./composer-controls.tsx";
import { rememberAnswerMarkdown } from "./markdown-registry.ts";
import { MessageToolbar } from "./message-toolbar.tsx";
import { messages } from "./messages.ts";
import { sideChatsPlugin } from "./plugin.ts";

/** Wraps the built-in AnswerFoot, recording each answer's exact Markdown source for Copy actions. */
function AnswerFootTracked(props: AnswerFootProps) {
	rememberAnswerMarkdown(props.answer.key, props.answer.markdown);
	return <props.BuiltIn {...props} />;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(Components, [componentOf(AnswerFoot, AnswerFootTracked, { replaces: true })]);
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
