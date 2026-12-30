// Language preference row in Your Settings -> Preferences -> Voice dictation.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	PreferenceChoice,
	type PreferenceControlProps,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import { DICTATION_LANGUAGES, DictationLanguage } from "./contract.ts";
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
