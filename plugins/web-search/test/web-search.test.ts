// Tests for web-search config parsing, RSS parsing, HTML text extraction, and SSRF guard.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_TIMEOUT_MS, evaluateWebSearchConfig, type WebSearchConfigState } from "../config.server.ts";
import { fetchWebPage, htmlToReadableText, isPrivateIp, parseBingRss, runWebSearch } from "../search.server.ts";

function fakeState(
	pi: WebSearchConfigState["layers"]["pi"],
	admin: WebSearchConfigState["layers"]["admin"] = { kind: "absent" },
): WebSearchConfigState {
	return { name: "rock3r.web-search.json", generation: 1, layers: { pi, admin }, problems: [] };
}

describe("evaluateWebSearchConfig", () => {
	it("defaults to bing with no config file", () => {
		const { config, entries } = evaluateWebSearchConfig(fakeState({ kind: "absent" }));
		assert.deepEqual(entries, []);
		assert.deepEqual(config, { provider: "bing", timeoutMs: DEFAULT_TIMEOUT_MS });
	});

	it("parses searxng/brave config and resolves $ENV_VAR apiKey", () => {
		const { config, entries } = evaluateWebSearchConfig(
			fakeState({
				kind: "read",
				value: { provider: "brave", apiKey: "$BRAVE_KEY", timeoutMs: 10_000 },
				sources: [],
			}),
			{ BRAVE_KEY: "bsa-123" },
		);
		assert.deepEqual(entries, []);
		assert.deepEqual(config, { provider: "brave", apiKey: "bsa-123", timeoutMs: 10_000 });
	});
});

describe("parseBingRss", () => {
	it("extracts items, decodes entities, and respects maxResults", () => {
		const xml = `<?xml version="1.0"?><rss><channel>
			<item><title>One &amp; Two</title><link>https://example.com/1</link><description>First &quot;snippet&quot;</description><pubDate>Mon, 01 Jan 2026</pubDate></item>
			<item><title>Second</title><link>https://example.com/2</link><description>Second snippet</description></item>
		</channel></rss>`;
		const results = parseBingRss(xml, 1);
		assert.deepEqual(results, [
			{
				title: "One & Two",
				url: "https://example.com/1",
				snippet: 'First "snippet"',
				published: "Mon, 01 Jan 2026",
			},
		]);
	});
});

describe("runWebSearch", () => {
	it("queries Bing RSS and parses results", async () => {
		const mockFetch: typeof fetch = async () =>
			new Response(
				`<rss><channel><item><title>Pi Roam</title><link>https://pi.dev</link><description>Agent OS</description></item></channel></rss>`,
				{ status: 200 },
			);
		const res = await runWebSearch({ provider: "bing", timeoutMs: 5_000 }, "pi roam", 5, undefined, mockFetch);
		assert.equal(res.provider, "bing");
		assert.equal(res.results.length, 1);
		assert.equal(res.results[0]?.title, "Pi Roam");
	});
});

describe("SSRF guard and HTML extraction", () => {
	it("blocks loopback and RFC1918 private IPs", () => {
		assert.equal(isPrivateIp("127.0.0.1"), true);
		assert.equal(isPrivateIp("10.0.0.5"), true);
		assert.equal(isPrivateIp("192.168.1.1"), true);
		assert.equal(isPrivateIp("172.16.0.1"), true);
		assert.equal(isPrivateIp("169.254.169.254"), true);
		assert.equal(isPrivateIp("::1"), true);
		assert.equal(isPrivateIp("93.184.216.34"), false);
	});

	it("extracts readable text and strips scripts/styles/nav", () => {
		const html = `<html><head><title>Demo Page</title><style>body{color:red}</style></head>
			<body><nav>Menu</nav><main><h1>Hello</h1><p>World &amp; friends.</p><script>alert(1)</script></main></body></html>`;
		const extracted = htmlToReadableText(html);
		assert.equal(extracted.title, "Demo Page");
		assert.equal(extracted.text.includes("Menu"), false);
		assert.equal(extracted.text.includes("alert"), false);
		assert.equal(extracted.text.includes("# Hello"), true);
		assert.equal(extracted.text.includes("World & friends."), true);
	});

	it("rejects private URLs in fetchWebPage", async () => {
		await assert.rejects(() => fetchWebPage("http://127.0.0.1:8080/secret"), /private IP/);
		await assert.rejects(() => fetchWebPage("http://localhost/test"), /local hostnames/);
	});
});
