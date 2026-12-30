// Contract for the generic Pi provider extension bridge: one ModelProvider thing kind that can represent
// any provider registered by a configured Pi coding-agent extension, plus the live BridgeCatalog contract.

import { arr, bool, editor, obj, oneOf, Server, str } from "@earendil-works/pi-roam/v1";
import { AttemptId, FlowName } from "@earendil-works/pi-roam/v1/auth";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { piProviderBridgePlugin } from "./plugin.ts";

/** Returns the credential flow name used for bridged provider `providerId`. */
export function flowForProvider(providerId: string): FlowName {
	return piProviderBridgePlugin.id(`flow.${providerId}`) as FlowName;
}

/** One configured Pi provider extension entry exposed to the page (for Make) and workers (for streaming). */
export const BridgedProviderSpec = obj({
	id: str({ min: 1 }),
	name: str({ min: 1 }),
	method: oneOf("oauth", "api_key"),
	flow: FlowName,
	/** Module path/specifier on the server's machine (empty string for browser callers). */
	module: str(),
	/** Whether to prefer device-code style auth flow (avoids opening a blank tab ahead of auth URL). */
	deviceCode: bool(),
});

/** Live catalog of bridged Pi provider extensions configured on this Pi. */
export const BridgeCatalog = piProviderBridgePlugin.remote("catalog", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: {
		providers: arr(BridgedProviderSpec),
	},
});

/** Generic ModelProvider thing kind backed by any configured Pi provider extension. */
export const BridgeProviderKind = piProviderBridgePlugin.thing("provider", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: obj({
		provider: str({ min: 1 }),
		attempt: AttemptId,
	}),
});

export type BridgeProviderKind = typeof BridgeProviderKind;
