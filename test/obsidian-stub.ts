// Minimal stand-in for the `obsidian` module so providers and templates run under Node.
import momentLib from "moment";
export const moment = momentLib;

export async function requestUrl(p: { url: string; method?: string; headers?: Record<string, string>; body?: string; contentType?: string }) {
	const headers: Record<string, string> = { ...(p.headers ?? {}) };
	if (p.contentType) headers["Content-Type"] = p.contentType;
	const res = await fetch(p.url, { method: p.method ?? "GET", headers, body: p.body });
	const buf = await res.arrayBuffer();
	const text = new TextDecoder().decode(buf);
	const h: Record<string, string> = {};
	res.headers.forEach((v, k) => (h[k] = v));
	return {
		status: res.status,
		text,
		headers: h,
		arrayBuffer: buf,
		get json() {
			return JSON.parse(text);
		},
	};
}

/** Rough HTML → Markdown, good enough to check provider output in tests. */
export function htmlToMarkdown(html: string): string {
	return html
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/p>\s*<p>/gi, "\n\n")
		.replace(/<\/?p>/gi, "")
		.replace(/<\/?(i|em)>/gi, "*")
		.replace(/<\/?(b|strong)>/gi, "**")
		.replace(/<[^>]+>/g, "")
		.replace(/&amp;/g, "&")
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'");
}
