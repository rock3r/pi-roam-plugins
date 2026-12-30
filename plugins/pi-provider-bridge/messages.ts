// User-facing strings for the Pi provider bridge plugin.

import { piProviderBridgePlugin } from "./plugin.ts";

export const messages = piProviderBridgePlugin.messages({
	en: {
		kindTitle: "Pi provider extension",
		providerName: (name: string) => name,
		apiKeyOf: (name: string) => `${name} API key`,
		chooseProvider: "Choose a provider",
		noProvidersConfigured:
			"No Pi provider extensions are configured yet. Add entries to rock3r.pi-provider-bridge.json in your Pi config folder.",
		finishSignIn: "Complete sign-in first.",
		notSignedIn: "Sign in to this provider first.",
		providerNotLoaded: "This provider extension is no longer configured on this Pi.",
		refreshFailed: "Could not refresh models. Try again.",
		signedIn: "Signed in",
		signInNeeded: "Sign in required",
		signInAgain: "Sign in again",
		methodOAuth: "OAuth",
		methodApiKey: "API key",
	},
});
