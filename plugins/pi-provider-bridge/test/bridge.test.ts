// Tests for pi-provider-bridge config parsing, extension loading, and Provider adaptation.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type BridgeConfigState, evaluateBridgeConfig } from "../config.server.ts";
import { loadExtensionModule, modelsFromLoaded, serverProviderOf } from "../extensions.ts";

function fakeState(
	pi: BridgeConfigState["layers"]["pi"],
	admin: BridgeConfigState["layers"]["admin"] = { kind: "absent" },
): BridgeConfigState {
	return { name: "rock3r.pi-provider-bridge.json", generation: 1, layers: { pi, admin }, problems: [] };
}

describe("evaluateBridgeConfig", () => {
	it("parses extension entries with optional provider, name, and deviceCode", () => {
		const { extensions, entries } = evaluateBridgeConfig(
			fakeState({
				kind: "read",
				value: {
					extensions: [
						{ module: "/opt/ext/a.ts", provider: "acme", name: "Acme AI", deviceCode: false },
						{ module: "~/ext/b.mjs" },
					],
				},
				sources: [],
			}),
		);
		assert.deepEqual(entries, []);
		assert.deepEqual(extensions, [
			{ module: "/opt/ext/a.ts", provider: "acme", name: "Acme AI", deviceCode: false },
			{ module: "~/ext/b.mjs", deviceCode: true },
		]);
	});

	it("reports invalid extension entries without crashing", () => {
		const { extensions, entries } = evaluateBridgeConfig(
			fakeState({
				kind: "read",
				value: {
					extensions: [{ module: "" }, { module: "/ok.ts", deviceCode: "yes" }, 42],
					extra: true,
				},
				sources: [],
			}),
		);
		assert.deepEqual(extensions, []);
		assert.equal(entries.length, 4);
	});
});

describe("loadExtensionModule", () => {
	it("collects all registered providers and adapts both OAuth and API key flows", async () => {
		const fakeImport = async () => ({
			default: (pi: { registerProvider: (id: string, cfg: unknown) => void; on: () => void }) => {
				pi.on();
				pi.registerProvider("demo-oauth", {
					baseUrl: "https://oauth.example/v1",
					api: "anthropic-messages",
					models: [{ id: "demo-1", name: "Demo 1", contextWindow: 200_000, maxTokens: 8192 }],
					oauth: {
						name: "Demo OAuth",
						login: async () => ({ access: "tok" }),
						refreshToken: async (c: Record<string, unknown>) => c,
						getApiKey: () => "tok",
					},
				});
				pi.registerProvider("demo-key", {
					name: "Demo Key",
					baseUrl: "https://key.example/v1",
					api: "openai-completions",
					authHeader: true,
					models: [{ id: "demo-2", name: "Demo 2", contextWindow: 128_000, maxTokens: 4096 }],
				});
			},
		});

		const loaded = await loadExtensionModule({ module: "/fake/ext.ts", deviceCode: true }, fakeImport);
		assert.equal(loaded.length, 2);

		const oauthProv = loaded.find((p) => p.id === "demo-oauth")!;
		assert.equal(oauthProv.method, "oauth");
		assert.equal(oauthProv.name, "Demo OAuth");
		assert.ok(serverProviderOf(oauthProv).auth.oauth !== undefined);

		const keyProv = loaded.find((p) => p.id === "demo-key")!;
		assert.equal(keyProv.method, "api_key");
		assert.equal(keyProv.name, "Demo Key");
		assert.ok(serverProviderOf(keyProv).auth.apiKey !== undefined);

		const models = modelsFromLoaded(keyProv, keyProv.config.models ?? []);
		assert.equal(models.length, 1);
		assert.equal(models[0]?.provider, "demo-key");
		assert.equal(models[0]?.baseUrl, "https://key.example/v1");
		assert.equal(models[0]?.api, "openai-completions");
	});

	it("filters by provider id when configured", async () => {
		const fakeImport = async () => ({
			default: (pi: { registerProvider: (id: string, cfg: unknown) => void }) => {
				pi.registerProvider("alpha", { baseUrl: "https://a.example", models: [] });
				pi.registerProvider("beta", { baseUrl: "https://b.example", models: [] });
			},
		});
		const loaded = await loadExtensionModule(
			{ module: "/fake/ext.ts", provider: "beta", name: "Custom Beta", deviceCode: true },
			fakeImport,
		);
		assert.equal(loaded.length, 1);
		assert.equal(loaded[0]?.id, "beta");
		assert.equal(loaded[0]?.name, "Custom Beta");
	});
});
