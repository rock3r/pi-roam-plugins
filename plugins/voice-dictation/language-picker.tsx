// Language preference row in Your Settings -> Preferences -> Voice dictation.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	PreferenceChoice,
	type PreferenceControlProps,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import { DICTATION_LANGUAGES, DictationLanguage, DictationTranscriptMode, TRANSCRIPT_MODES } from "./contract.ts";
import { messages } from "./messages.ts";

/** Picks the language hint sent to the speech-to-text server (saved immediately for this person). */
export function LanguagePicker(named: PreferenceControlProps) {
	const [language, setLanguage] = usePreference(DictationLanguage);
	const { t } = useMessages(messages);
	return (
		<PreferenceChoice
			data={{ "data-preference-choice": DictationLanguage.name }}
			onPick={setLanguage}
			options={DICTATION_LANGUAGES.map((code) => ({
				value: code,
				label: t("languageOption", code),
			}))}
			value={language}
			{...named}
		/>
	);
}

/** Picks clean vs verbatim transcript style (saved immediately for this person). */
export function TranscriptModePicker(named: PreferenceControlProps) {
	const [mode, setMode] = usePreference(DictationTranscriptMode);
	const { t } = useMessages(messages);
	return (
		<PreferenceChoice
			data={{ "data-preference-choice": DictationTranscriptMode.name }}
			onPick={setMode}
			options={TRANSCRIPT_MODES.map((value) => ({
				value,
				label: t("transcriptModeOption", value),
			}))}
			value={mode}
			{...named}
		/>
	);
}
