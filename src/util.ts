import { htmlToMarkdown } from "obsidian";

/** Turns provider HTML (AniList, Goodreads descriptions) into clean Markdown. */
export function htmlToMd(html: string | null | undefined): string {
	if (!html) return "";
	return htmlToMarkdown(html)
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

export function stripHtml(html: string | null | undefined): string {
	if (!html) return "";
	return html
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<[^>]+>/g, "")
		.replace(/&amp;/g, "&")
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.trim();
}

const pad = (n: number) => String(n).padStart(2, "0");

/** YYYY-MM-DD from a Date in UTC. */
export function isoDate(d: Date): string {
	return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Full date only when year, month and day are all known; otherwise "". */
export function fuzzyDate(d: { year?: number | null; month?: number | null; day?: number | null } | null | undefined): string {
	if (!d?.year || !d.month || !d.day) return "";
	return `${d.year}-${pad(d.month)}-${pad(d.day)}`;
}

export function uniq<T>(xs: T[]): T[] {
	return [...new Set(xs)];
}

export function compact<T>(xs: (T | null | undefined | "" | false)[]): T[] {
	return xs.filter(Boolean) as T[];
}

/** Characters Obsidian (or the OS) won't accept in a file name. */
export function safeFileName(name: string): string {
	return name
		.replace(/[\\/:*?"<>|#^[\]]/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^\.+/, "")
		.slice(0, 200);
}

export function errMsg(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}
