// Worker facet for web-search: registers `rock3r__web_search__search` and `rock3r__web_search__fetch`
// in every session's agent harness (Code Mode).

import { defineFacet, described, int, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { chord, defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { FetchResponse, SearchResponse, WebSearch } from "./contract.ts";
import { webSearchPlugin } from "./plugin.ts";

const SEARCH_TOOL = "rock3r__web_search__search";
const FETCH_TOOL = "rock3r__web_search__fetch";

export default defineFacet((_host, self) => {
	const search = defineTool({
		name: SEARCH_TOOL,
		description:
			"Search the public web for current information, docs, releases, or articles. Returns titles, URLs, snippets, " +
			"and dates. Follow up with `rock3r__web_search__fetch` when snippets are not enough.",
		parameters: obj({
			query: described(str({ min: 1, max: 500 }), "Search query string."),
			maxResults: opt(described(int({ min: 1, max: 20 }), "Maximum number of results to return (default 5).")),
		}),
		structuredOutputSchema: SearchResponse,
		replay: "safe",
		execute: async ({ query, maxResults }, _api, context) =>
			answered(
				await chord(
					async (ctx) =>
						(await ctx.get(WebSearch, {})).search(
							maxResults === undefined ? { query } : { query, maxResults },
							ctx,
						),
					context,
				),
			),
	});

	const fetchPage = defineTool({
		name: FETCH_TOOL,
		description:
			"Fetch a public HTTP/HTTPS URL and extract clean readable text (stripping scripts, styles, and navigation). " +
			"Private and loopback addresses are blocked.",
		parameters: obj({
			url: described(str({ min: 1, max: 2048 }), "The public http:// or https:// URL to fetch."),
			maxChars: opt(
				described(
					int({ min: 200, max: 100_000 }),
					"Maximum characters of extracted text to return (default 20000).",
				),
			),
		}),
		structuredOutputSchema: FetchResponse,
		replay: "safe",
		execute: async ({ url, maxChars }, _api, context) =>
			answered(
				await chord(
					async (ctx) =>
						(await ctx.get(WebSearch, {})).fetch(maxChars === undefined ? { url } : { url, maxChars }, ctx),
					context,
				),
			),
	});

	self.contribute(HarnessPlugins, [
		defineExtension({
			name: webSearchPlugin.id("tools"),
			tools: [search, fetchPage],
		}),
	]);
});
