// Server facet for web-search: watches optional `rock3r.web-search.json` and serves `WebSearch` to session workers.

import { contribute, defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { ConfigFiles, configFile } from "@earendil-works/pi-roam/v1/server";
import {
	CONFIG_REPORTER,
	DEFAULT_TIMEOUT_MS,
	evaluateWebSearchConfig,
	type ResolvedWebSearchConfig,
	WebSearchFile,
} from "./config.server.ts";
import { WebSearch } from "./contract.ts";
import { webSearchPlugin } from "./plugin.ts";
import { fetchWebPage, runWebSearch } from "./search.server.ts";

export default defineFacet((host, self) => {
	self.contribute(ConfigFiles, [WebSearchFile]);

	let current: ResolvedWebSearchConfig = { provider: "bing", timeoutMs: DEFAULT_TIMEOUT_MS };

	contribute(host, webSearchPlugin.id("keeper"), (own) => {
		const file = configFile(own, WebSearchFile);
		own.on(own.follow(file.attach), ({ value: state }) => {
			const evaluated = evaluateWebSearchConfig(state);
			current = evaluated.config;
			file.report({
				generation: state.generation,
				reporter: CONFIG_REPORTER,
				entries: [...evaluated.entries],
			});
		});
	});

	host.serve(WebSearch, (_params, principal) => {
		if (principal.kind !== "worker" && principal.kind !== "server") {
			throw forbidden("rock3r.web-search: web search tools are for session workers only");
		}
		return {
			search: async ({ query, maxResults }, ctx) => runWebSearch(current, query, maxResults ?? 5, ctx.abortSignal),
			fetch: async ({ url, maxChars }, ctx) =>
				fetchWebPage(url, maxChars ?? 20_000, current.timeoutMs, ctx.abortSignal),
		};
	});
});
