// Web facet for voice dictation: adds the tap-to-dictate microphone control to the composer,
// registers the toggle command for the command palette / shortcuts, and adds the language,
// model, and capability-gated transcript style rows in Your Settings.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command } from "@earendil-works/pi-roam/v1/web";
import { preferenceView } from "@earendil-works/pi-roam/v1/web/preferences";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { DictationLanguage, DictationModel, DictationTranscriptMode } from "./contract.ts";
import { DictateButton, ToggleDictation } from "./dictate-button.tsx";
import { LanguagePicker, ModelPicker, TranscriptModePicker } from "./language-picker.tsx";
import { messages } from "./messages.ts";
import { voiceDictationPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	command(self, ToggleDictation);
	composerPart(self, {
		slot: "controls",
		part: voiceDictationPlugin.id("dictate"),
		component: DictateButton,
	});
	preferenceView(self, {
		preference: DictationLanguage,
		group: messages.message("preferenceGroup"),
		title: messages.message("languageTitle"),
		description: messages.message("languageDescription"),
		component: LanguagePicker,
	});
	preferenceView(self, {
		preference: DictationModel,
		group: messages.message("preferenceGroup"),
		title: messages.message("modelTitle"),
		description: messages.message("modelDescription"),
		component: ModelPicker,
	});
	preferenceView(self, {
		preference: DictationTranscriptMode,
		group: messages.message("preferenceGroup"),
		title: messages.message("transcriptModeTitle"),
		description: messages.message("transcriptModeDescription"),
		component: TranscriptModePicker,
	});
});
