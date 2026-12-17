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

// ---- just enough of the rest of the API for bulk-scan tests (UI classes are never constructed)
export class TAbstractFile { path = ""; name = ""; parent: TFolder | null = null; }
export class TFile extends TAbstractFile { basename = ""; extension = "md"; }
export class TFolder extends TAbstractFile { children: TAbstractFile[] = []; isRoot() { return this.path === "/"; } }
export class Notice { constructor(_m?: string, _t?: number) {} hide() {} setMessage() { return this; } }
export class Modal { constructor(public app: any) {} open() {} close() {} }
export class Setting { constructor(_el: any) {} }
export class PluginSettingTab { constructor(public app: any, _p: any) {} }
export class Plugin {}
export class AbstractInputSuggest { constructor(_a: any, _e: any) {} }
export const setIcon = () => {};
export const normalizePath = (p: string) => p.replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
