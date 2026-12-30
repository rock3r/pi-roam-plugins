// Generic loader and adapter for Pi coding-agent provider extensions (`pi.registerProvider(id, config)`).
// Runs any extension module against a lightweight stand-in for Pi's extension API and converts its registered
// provider(s) into pi-ai `Provider` objects for server sign-in/refresh and worker streaming.

import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Api, Model, Provider } from "@earendil-works/pi-roam/v1";

/** Subset of Pi's extension `ProviderConfig` bridged into Pi Roam. */
export type RegisteredExtensionProvider = {
	readonly name?: string;
	readonly baseUrl?: string;
	readonly api?: Api;
	readonly headers?: Record<string, string>;
	readonly authHeader?: boolean;
	readonly models?: readonly ModelDefinition[];
	readonly stream?: Provider["stream"];
	readonly streamSimple?: Provider["streamSimple"];
	refreshModels?(context: unknown): Promise<readonly ModelDefinition[]>;
	readonly oauth?: {
		readonly name?: string;
		login(callbacks: unknown): Promise<Record<string, unknown>>;
		refreshToken(credentials: unknown, signal?: AbortSignal): Promise<Record<string, unknown>>;
		getApiKey(credentials: unknown): string;
		modifyModels?(models: Model<Api>[], credentials: unknown): Model<Api>[];
	};
};

export type ModelDefinition = Partial<Model<Api>> & { readonly id: string };

/** One configured entry from `rock3r.pi-provider-bridge.json`. */
export type ExtensionEntry = {
	readonly module: string;
	readonly provider?: string;
	readonly name?: string;
	readonly deviceCode: boolean;
};

/** One provider loaded from a Pi extension module. */
export type LoadedExtensionProvider = {
	readonly id: string;
	readonly name: string;
	readonly method: "oauth" | "api_key";
	readonly module: string;
	readonly deviceCode: boolean;
	readonly config: RegisteredExtensionProvider;
};

type ExtensionFactory = (api: ExtensionApiShim) => void | Promise<void>;

type ExtensionApiShim = {
	registerProvider: (id: string, config: RegisteredExtensionProvider) => void;
	on: (...args: unknown[]) => void;
	registerTool: (...args: unknown[]) => void;
	registerCommand: (...args: unknown[]) => void;
	registerShortcut: (...args: unknown[]) => void;
	registerFlag: (...args: unknown[]) => void;
	getFlag: (name: string) => unknown;
};

/** Converts a local path (`~/...`, `/...`, `./...`) to a file URL, leaving bare package specifiers as-is. */
export function resolveModuleSpecifier(specifier: string): string {
	const trimmed = specifier.trim();
	if (trimmed.startsWith("file://")) return trimmed;
	if (trimmed.startsWith("~/")) {
		return pathToFileURL(path.join(homedir(), trimmed.slice(2))).href;
	}
	if (trimmed.startsWith("/") || trimmed.startsWith("./") || trimmed.startsWith("../")) {
		return pathToFileURL(path.resolve(trimmed)).href;
	}
	return trimmed;
}

/** Loads a Pi extension module and collects every `registerProvider(id, config)` call it makes. */
export async function loadExtensionModule(
	entry: ExtensionEntry,
	importModule: (specifier: string) => Promise<Record<string, unknown>> = (s) => import(s),
): Promise<LoadedExtensionProvider[]> {
	const specifier = resolveModuleSpecifier(entry.module);
	const loaded = await importModule(specifier);
	const factory = (loaded.default ?? loaded.extension ?? loaded.activate) as ExtensionFactory | undefined;
	if (typeof factory !== "function") {
		throw new Error("module does not export a default extension function");
	}

	const collected = new Map<string, RegisteredExtensionProvider>();
	const api: ExtensionApiShim = {
		registerProvider: (id, config) => {
			if (typeof id === "string" && id.trim() !== "" && config !== null && typeof config === "object") {
				collected.set(id.trim(), config);
			}
		},
		on: () => {},
		registerTool: () => {},
		registerCommand: () => {},
		registerShortcut: () => {},
		registerFlag: () => {},
		getFlag: () => undefined,
	};

	await factory(api);

	if (entry.provider !== undefined) {
		const config = collected.get(entry.provider);
		if (config === undefined) {
			throw new Error(`extension did not register provider "${entry.provider}"`);
		}
		return [toLoadedProvider(entry.provider, config, entry)];
	}

	if (collected.size === 0) {
		throw new Error("extension did not register any providers");
	}

	const results: LoadedExtensionProvider[] = [];
	for (const [id, config] of collected) {
		results.push(toLoadedProvider(id, config, entry));
	}
	return results;
}

function toLoadedProvider(
	id: string,
	config: RegisteredExtensionProvider,
	entry: ExtensionEntry,
): LoadedExtensionProvider {
	const name = entry.name?.trim() || config.oauth?.name?.trim() || config.name?.trim() || id;
	const method = config.oauth !== undefined ? "oauth" : "api_key";
	return {
		id,
		name,
		method,
		module: entry.module,
		deviceCode: entry.deviceCode,
		config,
	};
}

/** Normalizes an extension's model definitions into plain-JSON pi-ai `Model` entries. */
export function modelsFromLoaded(loaded: LoadedExtensionProvider, models: readonly ModelDefinition[]): Model<Api>[] {
	const { api, baseUrl } = loaded.config;
	return models.map(
		(model) =>
			JSON.parse(
				JSON.stringify({
					...model,
					api: model.api ?? api ?? "openai-completions",
					provider: loaded.id,
					baseUrl: model.baseUrl ?? baseUrl ?? "",
				}),
			) as Model<Api>,
	);
}

/** Adapts a loaded extension provider into a pi-ai `Provider` for server sign-in, token refresh, and authorization. */
export function serverProviderOf(loaded: LoadedExtensionProvider): Provider {
	const { id, name, config } = loaded;
	const authOf = (apiKey: string) => ({
		apiKey,
		headers: {
			...config.headers,
			...(config.authHeader === true ? { Authorization: `Bearer ${apiKey}` } : {}),
		},
	});
	const { oauth } = config;
	const workerOnly = () => {
		throw new Error("pi-provider-bridge: model requests run on a session worker");
	};
	return {
		id,
		name,
		baseUrl: config.baseUrl ?? "",
		auth:
			oauth === undefined
				? {
						apiKey: {
							name: `${name} API key`,
							login: async (interaction) => ({
								type: "api_key",
								key: (
									await interaction.prompt({ type: "secret", message: `Enter your ${name} API key` })
								).trim(),
							}),
							resolve: async ({ credential }) =>
								credential?.key === undefined ? undefined : { auth: authOf(credential.key), source: "API key" },
						},
					}
				: {
						oauth: {
							name: oauth.name ?? name,
							login: async (on) => {
								let returnTo: string | undefined;
								const ended = new AbortController();
								const credential = await oauth
									.login({
										onAuth: (info: { readonly url: string }) => {
											returnTo = URL.parse(info.url)?.searchParams.get("redirect_uri") ?? undefined;
											on.notify({ type: "auth_url", ...info } as never);
										},
										onDeviceCode: (info: object) => on.notify({ type: "device_code", ...info } as never),
										onPrompt: (prompt: object) => on.prompt({ type: "text", ...prompt } as never),
										onProgress: (message: string) => on.notify({ type: "progress", message }),
										onManualCodeInput: () =>
											on.prompt({
												type: "manual_code",
												message: "Complete login in your browser, or paste the final redirect URL here:",
												...(returnTo === undefined ? {} : { placeholder: returnTo }),
												signal: AbortSignal.any([ended.signal, on.signal]),
											} as never),
										onSelect: (prompt: object) => on.prompt({ type: "select", ...prompt } as never),
										signal: on.signal,
									})
									.finally(() => ended.abort());
								return { ...credential, type: "oauth" } as never;
							},
							refresh: async (credential, signal) =>
								({ ...(await oauth.refreshToken(credential, signal)), type: "oauth" }) as never,
							toAuth: async (credential) => authOf(oauth.getApiKey(credential)),
						},
					},
		getModels: () => modelsFromLoaded(loaded, config.models ?? []),
		stream: workerOnly,
		streamSimple: workerOnly,
	};
}
