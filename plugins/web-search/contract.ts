// Remote contract between session workers and the server for web search and page fetching.

import { arr, bool, int, method, obj, opt, Server, str } from "@earendil-works/pi-roam/v1";
import { webSearchPlugin } from "./plugin.ts";

/** One web search result entry. */
export const SearchResultItem = obj({
	title: str(),
	url: str(),
	snippet: str(),
	published: opt(str()),
});

/** Answer of `WebSearch.search`. */
export const SearchResponse = obj({
	provider: str(),
	query: str(),
	results: arr(SearchResultItem),
});

/** Answer of `WebSearch.fetch`. */
export const FetchResponse = obj({
	url: str(),
	finalUrl: str(),
	status: int(),
	contentType: str(),
	title: opt(str()),
	text: str(),
	truncated: bool(),
});

/** Server-side web search & URL fetch contract called by session workers. */
export const WebSearch = webSearchPlugin.remote("service", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	methods: {
		search: method(
			obj({
				query: str({ min: 1, max: 500 }),
				maxResults: opt(int({ min: 1, max: 20 })),
			}),
			SearchResponse,
		),
		fetch: method(
			obj({
				url: str({ min: 1, max: 2048 }),
				maxChars: opt(int({ min: 200, max: 100_000 })),
			}),
			FetchResponse,
		),
	},
});
