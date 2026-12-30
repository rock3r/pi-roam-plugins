// Worker facet for pi-provider-bridge: follows `BridgeCatalog` from the server, loads configured extension
// modules on demand, and dispatches model requests to the extension's `streamSimple`/`stream` or the matching
// built-in pi-ai streaming API (`anthropic-messages`, `openai-completions`, `openai-responses`,
// `google-generative-ai`, `mistral-conversations`).

import { type Api, contribute, defineFacet, type Model, type Provider, reportError } from "@earendil-works/pi-roam/v1";
import {
	anthropicMessagesApi,
	googleGenerativeAIApi,
	mistralConversationsApi,
	openAICompletionsApi,
	openAIResponsesApi,
} from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { BridgeCatalog, BridgeProviderKind } from "./contract.ts";
import { type LoadedExtensionProvider, loadExtensionModule } from "./extensions.ts";
import { piProviderBridgePlugin } from "./plugin.ts";

type BuiltInApi = {
	stream: Provider["stream"];
	streamSimple: Provider["streamSimple"];
};

function builtInApiFor(api: Api): BuiltInApi {
	switch (api) {
		case "anthropic-messages":
			return anthropicMessagesApi() as unknown as BuiltInApi;
		case "openai-responses":
			return openAIResponsesApi() as unknown as BuiltInApi;
		case "google-generative-ai":
			return googleGenerativeAIApi() as unknown as BuiltInApi;
		case "mistral-conversations":
			return mistralConversationsApi() as unknown as BuiltInApi;
		default:
			return openAICompletionsApi() as unknown as BuiltInApi;
	}
}

export default defineFacet((host, self) => {
	thingHarness(self, BridgeProviderKind);

	contribute(host, piProviderBridgePlugin.id("worker-bridge"), (own) => {
		const catalog = own.get(BridgeCatalog, {});
		const loaded = new Map<string, LoadedExtensionProvider>();
		const builtIns = new Map<Api, BuiltInApi>();

		const syncCatalog = async (
			specs: readonly {
				readonly id: string;
				readonly name: string;
				readonly module: string;
				readonly deviceCode: boolean;
			}[],
		) => {
			for (const spec of specs) {
				if (spec.module === "") continue;
				const existing = loaded.get(spec.id);
				if (existing !== undefined && existing.module === spec.module) continue;
				try {
					const found = await loadExtensionModule({
						module: spec.module,
						provider: spec.id,
						name: spec.name,
						deviceCode: spec.deviceCode,
					});
					for (const item of found) loaded.set(item.id, item);
				} catch (error) {
					reportError(`rock3r.pi-provider-bridge: worker could not load provider ${spec.id}`, error);
				}
			}
		};

		own.on(catalog.providers, ({ value }) => {
			void syncCatalog(value);
		});

		const resolveStream = (model: Model<Api>): BuiltInApi => {
			const ext = loaded.get(model.provider);
			if (ext?.config.streamSimple !== undefined) {
				const { streamSimple, stream } = ext.config;
				return {
					stream: stream ?? ((m, context, options) => streamSimple(m, context, options as never)),
					streamSimple,
				};
			}
			if (ext?.config.stream !== undefined) {
				const { stream } = ext.config;
				return {
					stream,
					streamSimple: (m, context, options) => stream(m, context, options as never),
				};
			}
			let cached = builtIns.get(model.api);
			if (cached === undefined) {
				cached = builtInApiFor(model.api);
				builtIns.set(model.api, cached);
			}
			return cached;
		};

		const dispatcher: Provider = {
			id: piProviderBridgePlugin.name,
			name: "Pi provider bridge",
			baseUrl: "",
			auth: {},
			getModels: () => [],
			stream: (model, context, options) => resolveStream(model).stream(model, context, options),
			streamSimple: (model, context, options) => resolveStream(model).streamSimple(model, context, options),
		};

		own.contribute(ModelProviderCode, [
			{
				kind: BridgeProviderKind.name,
				load: async () => {
					await syncCatalog(catalog.providers.value);
					return dispatcher;
				},
			},
		]);
	});
});
