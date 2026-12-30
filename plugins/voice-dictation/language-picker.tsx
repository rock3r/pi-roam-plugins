// Settings rows in Your Settings -> Preferences -> Voice dictation:
// - Dictation language
// - Transcription model (populated from the backend's `/v1/models` list)
// - Transcript style (Clean / Verbatim) — shown ONLY when the active model supports `transcript_mode`!

import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	PreferenceChoice,
	type PreferenceControlProps,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import {
	DEFAULT_MODEL_CHOICE,
	DICTATION_LANGUAGES,
	Dictation,
	DictationLanguage,
	DictationModel,
	DictationTranscriptMode,
	TRANSCRIPT_MODES,
} from "./contract.ts";
import { messages } from "./messages.ts";

const CAPABILITIES_READ = ["configured", "defaultModel", "models"] as const;
const NO_PARAMS = {} as const;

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

/** Picks which transcription model to use when the backend advertises models. */
export function ModelPicker(named: PreferenceControlProps) {
	const [selected, setSelected] = usePreference(DictationModel);
	const hold = useHeld(Dictation, NO_PARAMS, CAPABILITIES_READ);
	const { t } = useMessages(messages);

	if (hold.kind !== "ready" || !hold.held.data.configured) return null;
	const { defaultModel, models } = hold.held.data;
	if (models.length === 0 && defaultModel === "") return null;

	const options = [
		{ value: DEFAULT_MODEL_CHOICE, label: t("modelDefault", defaultModel) },
		...models.map((m) => ({ value: m.id, label: m.id })),
	];
	const current = options.some((opt) => opt.value === selected) ? selected : DEFAULT_MODEL_CHOICE;

	return (
		<PreferenceChoice
			data={{ "data-preference-choice": DictationModel.name }}
			onPick={setSelected}
			options={options}
			value={current}
			{...named}
		/>
	);
}

/** Picks clean vs verbatim transcript style — rendered ONLY when the selected model supports `transcript_mode`. */
export function TranscriptModePicker(named: PreferenceControlProps) {
	const [mode, setMode] = usePreference(DictationTranscriptMode);
	const [selectedModel] = usePreference(DictationModel);
	const hold = useHeld(Dictation, NO_PARAMS, CAPABILITIES_READ);
	const { t } = useMessages(messages);

	if (hold.kind !== "ready" || !hold.held.data.configured) return null;
	const { defaultModel, models } = hold.held.data;
	const activeId = selectedModel === DEFAULT_MODEL_CHOICE ? defaultModel : selectedModel;
	const activeModel = models.find((m) => m.id === activeId) ?? models[0];
	if (activeModel?.supportsTranscriptMode !== true) return null;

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
