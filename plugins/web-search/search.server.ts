// Web search implementations (Bing RSS, SearXNG, Brave, Tavily) and SSRF-safe HTML-to-text page fetcher.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { ResolvedWebSearchConfig } from "./config.server.ts";

export type SearchItem = {
	readonly title: string;
	readonly url: string;
	readonly snippet: string;
	readonly published?: string;
};

const BROWSER_UA =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MAX_FETCH_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_CHARS = 20_000;

/** Decodes common XML/HTML entities. */
export function decodeEntities(input: string): string {
	return input
		.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
		.replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
			const code = Number.parseInt(hex, 16);
			return Number.isFinite(code) ? String.fromCodePoint(code) : "";
		})
		.replace(/&#(\d+);/g, (_m, dec: string) => {
			const code = Number.parseInt(dec, 10);
			return Number.isFinite(code) ? String.fromCodePoint(code) : "";
		})
		.replace(/&quot;/g, '"')
		.replace(/&apos;|&#39;/g, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&nbsp;/g, " ")
		.replace(/&amp;/g, "&");
}

function tagText(xml: string, tag: string): string {
	const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i").exec(xml);
	return match?.[1] === undefined
		? ""
		: decodeEntities(match[1])
				.replace(/<[^>]+>/g, "")
				.trim();
}

/** Parses Bing RSS XML items into clean search results. */
export function parseBingRss(xml: string, maxResults: number): SearchItem[] {
	const results: SearchItem[] = [];
	const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
	let match = itemRegex.exec(xml);
	while (match !== null && results.length < maxResults) {
		const block = match[1] ?? "";
		const title = tagText(block, "title");
		const url = tagText(block, "link");
		const snippet = tagText(block, "description");
		const published = tagText(block, "pubDate");
		if (title !== "" && url !== "") {
			results.push({
				title,
				url,
				snippet,
				...(published === "" ? {} : { published }),
			});
		}
		match = itemRegex.exec(xml);
	}
	return results;
}

/** Runs a web search against the configured provider. */
export async function runWebSearch(
	config: ResolvedWebSearchConfig,
	query: string,
	maxResults: number,
	signal: AbortSignal | undefined,
	fetchImpl: typeof fetch = fetch,
): Promise<{ readonly provider: string; readonly query: string; readonly results: SearchItem[] }> {
	const limit = Math.max(1, Math.min(20, maxResults));
	const combinedSignal =
		signal === undefined
			? AbortSignal.timeout(config.timeoutMs)
			: AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)]);

	if (config.provider === "searxng") {
		if (config.endpoint === undefined) {
			throw new Error("web-search: searxng provider requires `endpoint` in rock3r.web-search.json");
		}
		const url = `${config.endpoint}/search?${new URLSearchParams({ q: query, format: "json" }).toString()}`;
		const res = await fetchImpl(url, {
			headers: { accept: "application/json", "user-agent": BROWSER_UA },
			signal: combinedSignal,
		});
		if (!res.ok) throw new Error(`web-search: searxng returned HTTP ${res.status}`);
		const payload = (await res.json()) as { results?: unknown };
		const rows = Array.isArray(payload.results) ? payload.results : [];
		const results: SearchItem[] = [];
		for (const row of rows) {
			if (results.length >= limit) break;
			if (row === null || typeof row !== "object") continue;
			const r = row as Record<string, unknown>;
			const title = typeof r.title === "string" ? r.title.trim() : "";
			const link = typeof r.url === "string" ? r.url.trim() : "";
			const snippet = typeof r.content === "string" ? r.content.trim() : "";
			const published = typeof r.publishedDate === "string" ? r.publishedDate.trim() : "";
			if (title !== "" && link !== "") {
				results.push({ title, url: link, snippet, ...(published === "" ? {} : { published }) });
			}
		}
		return { provider: "searxng", query, results };
	}

	if (config.provider === "brave") {
		if (config.apiKey === undefined) {
			throw new Error("web-search: brave provider requires `apiKey` in rock3r.web-search.json");
		}
		const endpoint = config.endpoint ?? "https://api.search.brave.com/res/v1/web/search";
		const url = `${endpoint}?${new URLSearchParams({ q: query, count: String(limit) }).toString()}`;
		const res = await fetchImpl(url, {
			headers: { accept: "application/json", "x-subscription-token": config.apiKey },
			signal: combinedSignal,
		});
		if (!res.ok) throw new Error(`web-search: brave returned HTTP ${res.status}`);
		const payload = (await res.json()) as { web?: { results?: unknown } };
		const rows = Array.isArray(payload.web?.results) ? payload.web.results : [];
		const results: SearchItem[] = [];
		for (const row of rows) {
			if (results.length >= limit) break;
			if (row === null || typeof row !== "object") continue;
			const r = row as Record<string, unknown>;
			const title = typeof r.title === "string" ? r.title.trim() : "";
			const link = typeof r.url === "string" ? r.url.trim() : "";
			const snippet = typeof r.description === "string" ? r.description.trim() : "";
			const published = typeof r.age === "string" ? r.age.trim() : "";
			if (title !== "" && link !== "") {
				results.push({ title, url: link, snippet, ...(published === "" ? {} : { published }) });
			}
		}
		return { provider: "brave", query, results };
	}

	if (config.provider === "tavily") {
		if (config.apiKey === undefined) {
			throw new Error("web-search: tavily provider requires `apiKey` in rock3r.web-search.json");
		}
		const endpoint = config.endpoint ?? "https://api.tavily.com/search";
		const res = await fetchImpl(endpoint, {
			method: "POST",
			headers: { "content-type": "application/json", accept: "application/json" },
			body: JSON.stringify({ api_key: config.apiKey, query, max_results: limit }),
			signal: combinedSignal,
		});
		if (!res.ok) throw new Error(`web-search: tavily returned HTTP ${res.status}`);
		const payload = (await res.json()) as { results?: unknown };
		const rows = Array.isArray(payload.results) ? payload.results : [];
		const results: SearchItem[] = [];
		for (const row of rows) {
			if (results.length >= limit) break;
			if (row === null || typeof row !== "object") continue;
			const r = row as Record<string, unknown>;
			const title = typeof r.title === "string" ? r.title.trim() : "";
			const link = typeof r.url === "string" ? r.url.trim() : "";
			const snippet = typeof r.content === "string" ? r.content.trim() : "";
			const published = typeof r.published_date === "string" ? r.published_date.trim() : "";
			if (title !== "" && link !== "") {
				results.push({ title, url: link, snippet, ...(published === "" ? {} : { published }) });
			}
		}
		return { provider: "tavily", query, results };
	}

	// Default: Bing RSS (free, zero API key required).
	const endpoint = config.endpoint ?? "https://www.bing.com/search";
	const url = `${endpoint}?${new URLSearchParams({ format: "rss", q: query, count: String(limit) }).toString()}`;
	const res = await fetchImpl(url, {
		headers: {
			"user-agent": BROWSER_UA,
			accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
			"accept-language": "en-US,en;q=0.9",
		},
		signal: combinedSignal,
	});
	if (!res.ok) throw new Error(`web-search: bing returned HTTP ${res.status}`);
	const xml = await res.text();
	return { provider: "bing", query, results: parseBingRss(xml, limit) };
}

/** Returns true if an IPv4 or IPv6 address is loopback, private, link-local, or otherwise non-public. */
export function isPrivateIp(address: string): boolean {
	const ip = address.toLowerCase().replace(/^::ffff:/, "");
	if (ip === "::1" || ip === "::" || ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd")) {
		return true;
	}
	const parts = ip.split(".").map((n) => Number.parseInt(n, 10));
	if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false;
	const [a, b] = parts as [number, number, number, number];
	if (a === 0 || a === 10 || a === 127) return true;
	if (a === 169 && b === 254) return true;
	if (a === 172 && b >= 16 && b <= 31) return true;
	if (a === 192 && b === 168) return true;
	if (a === 100 && b >= 64 && b <= 127) return true;
	return false;
}

/** Checks that a target URL is public HTTP/HTTPS and does not resolve to a private/loopback IP. */
async function assertPublicUrl(
	rawUrl: string,
	resolveHost: (host: string) => Promise<readonly { readonly address: string }[]> = (h) => lookup(h, { all: true }),
): Promise<URL> {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		throw new Error("web-search: invalid URL");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error("web-search: only http and https URLs are allowed");
	}
	const host = parsed.hostname.toLowerCase();
	if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
		throw new Error("web-search: local hostnames are blocked");
	}
	if (isIP(host) !== 0) {
		if (isPrivateIp(host)) throw new Error("web-search: private IP addresses are blocked");
		return parsed;
	}
	const addresses = await resolveHost(host);
	if (addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) {
		throw new Error("web-search: host resolves to a private or loopback address");
	}
	return parsed;
}

/** Strips boilerplate HTML tags and converts readable markup to clean plain/Markdown text. */
export function htmlToReadableText(html: string): { readonly title?: string; readonly text: string } {
	const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
	const title = titleMatch?.[1] === undefined ? undefined : decodeEntities(titleMatch[1]).replace(/\s+/g, " ").trim();

	// Prefer `<main>` or `<article>` if substantial, otherwise use `<body>` or full doc.
	const mainMatch = /<(?:main|article)\b[^>]*>([\s\S]*?)<\/(?:main|article)>/i.exec(html);
	const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
	const source = mainMatch?.[1] !== undefined && mainMatch[1].length > 400 ? mainMatch[1] : (bodyMatch?.[1] ?? html);

	const cleaned = source
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/<(script|style|noscript|svg|nav|footer|header|aside|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/(?:p|div|section|article|tr|li|blockquote|pre|h[1-6])>/gi, "\n")
		.replace(/<li\b[^>]*>/gi, "- ")
		.replace(/<h([1-6])\b[^>]*>/gi, (_m, level: string) => `\n${"#".repeat(Number(level))} `)
		.replace(/<[^>]+>/g, " ");

	const text = decodeEntities(cleaned)
		.replace(/\r\n?/g, "\n")
		.replace(/[ \t]+/g, " ")
		.replace(/ *\n */g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();

	return {
		...(title === undefined || title === "" ? {} : { title }),
		text,
	};
}

/** Fetches a public web page safely and returns readable text truncated to `maxChars`. */
export async function fetchWebPage(
	rawUrl: string,
	maxChars: number = DEFAULT_MAX_CHARS,
	timeoutMs: number = 15_000,
	signal?: AbortSignal,
	fetchImpl: typeof fetch = fetch,
	resolveHost?: (host: string) => Promise<readonly { readonly address: string }[]>,
): Promise<{
	readonly url: string;
	readonly finalUrl: string;
	readonly status: number;
	readonly contentType: string;
	readonly title?: string;
	readonly text: string;
	readonly truncated: boolean;
}> {
	const parsed = await assertPublicUrl(rawUrl, resolveHost);
	const combinedSignal =
		signal === undefined ? AbortSignal.timeout(timeoutMs) : AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);

	const res = await fetchImpl(parsed.toString(), {
		method: "GET",
		redirect: "follow",
		headers: {
			"user-agent": BROWSER_UA,
			accept: "text/html, text/plain, application/json, application/xml;q=0.9, */*;q=0.5",
			"accept-language": "en-US,en;q=0.9",
		},
		signal: combinedSignal,
	});

	const finalUrl = res.url || parsed.toString();
	if (finalUrl !== parsed.toString()) {
		await assertPublicUrl(finalUrl, resolveHost);
	}

	const contentType =
		(res.headers.get("content-type") ?? "text/plain").split(";")[0]?.trim().toLowerCase() ?? "text/plain";
	const reader = res.body?.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;
	let byteTruncated = false;
	if (reader !== undefined) {
		for (;;) {
			const next = await reader.read();
			if (next.done) break;
			if (totalBytes + next.value.byteLength > MAX_FETCH_BYTES) {
				chunks.push(next.value.subarray(0, MAX_FETCH_BYTES - totalBytes));
				byteTruncated = true;
				await reader.cancel().catch(() => undefined);
				break;
			}
			chunks.push(next.value);
			totalBytes += next.value.byteLength;
		}
	}

	const rawText = Buffer.concat(chunks).toString("utf8");
	let title: string | undefined;
	let bodyText = rawText;

	if (contentType.includes("html")) {
		const extracted = htmlToReadableText(rawText);
		title = extracted.title;
		bodyText = extracted.text;
	}

	const charTruncated = bodyText.length > maxChars;
	const text = charTruncated ? bodyText.slice(0, maxChars) : bodyText;

	return {
		url: parsed.toString(),
		finalUrl,
		status: res.status,
		contentType,
		...(title === undefined ? {} : { title }),
		text,
		truncated: byteTruncated || charTruncated,
	};
}
