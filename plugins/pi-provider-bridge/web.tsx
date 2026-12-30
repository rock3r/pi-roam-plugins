// Web facet for pi-provider-bridge: lets people add any configured Pi provider extension via SignInForm
// and manage its models, refresh, re-sign-in, and prompt cache in Settings.

import { Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, type InputOf, Translations } from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import {
	CheckIcon,
	ChoiceRow,
	ErrorLine,
	type MakeProps,
	NeurologyIcon,
	RefreshIcon,
	RowList,
	RowNote,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useHeld,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { ModelsRefreshedRow, ModelsRow, PromptCacheSettings } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import { BridgeCatalog, BridgeProviderKind, flowForProvider } from "./contract.ts";
import { messages } from "./messages.ts";

const CATALOG_READ = ["providers"] as const;
const NO_PARAMS = {} as const;
const SETTINGS_READ = ["info", "models", "modelsRefreshedAt", "promptCache"] as const;
const STATUS_READ = ["info"] as const;

export default defineFacet((_host, self) => {
	thingPage(self, BridgeProviderKind, {
		title: messages.message("kindTitle"),
		icon: NeurologyIcon,
		views: [],
		configuration: true,
		make: { component: BridgeMake },
		status: { component: BridgeStatus, read: STATUS_READ },
		settings: { component: BridgeSettings, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
});

function BridgeMake({ onState, blocked }: MakeProps<InputOf<BridgeProviderKind>>) {
	const { t } = useMessages(messages);
	const catalog = useHeld(BridgeCatalog, NO_PARAMS, CATALOG_READ);
	const providers = catalog.kind === "ready" ? catalog.held.data.providers : [];
	const [chosenId, setChosenId] = useState<string | undefined>(undefined);
	const [attempt, setAttempt] = useState<AttemptId | undefined>(undefined);

	const selected =
		providers.find((item) => item.id === chosenId) ?? (providers.length === 1 ? providers[0] : undefined);

	useMakeState(onState, () => {
		if (selected === undefined) return { kind: "missing", line: t("chooseProvider") };
		if (attempt === undefined) return { kind: "missing", line: t("finishSignIn") };
		return { kind: "ready", input: { provider: selected.id, attempt } };
	}, [selected, attempt, t]);

	if (catalog.kind === "ready" && providers.length === 0) {
		return <RowNote>{t("noProvidersConfigured")}</RowNote>;
	}

	return (
		<div inert={blocked}>
			<Stack align="stretch" gap="medium">
				{providers.length > 1 ? (
					<RowList>
						{providers.map((item) => (
							<ChoiceRow
								end={
									<>
										<Text>{t(item.method === "oauth" ? "methodOAuth" : "methodApiKey")}</Text>
										{selected?.id === item.id ? <CheckIcon /> : null}
									</>
								}
								Icon={NeurologyIcon}
								key={item.id}
								name={item.name}
								onChoose={() => {
									setChosenId(item.id);
									setAttempt(undefined);
								}}
							/>
						))}
					</RowList>
				) : null}
				{selected === undefined ? null : (
					<SignInResume key={selected.id} value="started-here">
						<SignInForm
							flow={selected.flow}
							name={selected.name}
							onDone={setAttempt}
							onUndone={() => setAttempt(undefined)}
							press="choices"
						/>
					</SignInResume>
				)}
			</Stack>
		</div>
	);
}

function BridgeStatus({ held }: ThingSettingsProps<BridgeProviderKind, typeof STATUS_READ>) {
	const { t } = useMessages(messages);
	return <Text>{t(held.data.info.status === "signedIn" ? "signedIn" : "signInNeeded")}</Text>;
}

function BridgeSettings({ thing, held, readOnly }: ThingSettingsProps<BridgeProviderKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { info, models, modelsRefreshedAt, promptCache } = held.data;
	const manage = readOnly ? undefined : held.can.manage;
	const refreshing = useAction(held.can.manage);
	const signing = useAction(held.can.manage);
	const flow = flowForProvider(info.providerType);

	return (
		<Stack align="stretch" gap="small">
			<RowList>
				<ModelsRow models={models.rows} providerName={info.providerName} />
				<ModelsRefreshedRow
					refreshedAt={modelsRefreshedAt}
					refresh={
						manage === undefined
							? undefined
							: {
									run: () => void refreshing.run((ctx) => manage.refreshModels({}, ctx)),
									pending: refreshing.pending,
								}
					}
				/>
			</RowList>
			<ErrorLine text={refreshing.error} />
			{manage === undefined ? null : (
				<SignInForm
					flow={flow}
					Icon={RefreshIcon}
					label={t("signInAgain")}
					name={info.providerName}
					onDone={(attempt) => void signing.run((ctx) => manage.signInAgain({ attempt }, ctx))}
					press="row"
				/>
			)}
			<ErrorLine text={signing.error} />
			<PromptCacheSettings provider={thing} promptCache={promptCache} set={manage?.setPromptCache} />
		</Stack>
	);
}
