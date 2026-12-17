/**
 * Alternative covers for the "Change cover" command, grouped by where they come from.
 *  - games: SteamGridDB grids + IGDB's cover
 *  - books: Goodreads (current + other editions, best effort) + Open Library edition covers
 *  - movies / TV: TMDB posters
 *  - anime / manga: AniList's one cover
 */
import type MediaClipperPlugin from "./main";
import { http } from "./http";
import { MediaData } from "./types";

export interface CoverOption {
	url: string;
	thumb: string;
	label: string;
}

export interface CoverGroup {
	name: string;
	options: CoverOption[];
	note?: string;
}

const TMDB_IMG = "https://image.tmdb.org/t/p/";
const OL = "https://openlibrary.org";
const OL_COVERS = "https://covers.openlibrary.org/b/id";

export async function tmdbPosters(plugin: MediaClipperPlugin, data: MediaData): Promise<CoverGroup> {
	const key = plugin.settings.tmdbApiKey.trim();
	const kind = data.mediaType === "tv" ? "tv" : "movie";
	const url = new URL(`https://api.themoviedb.org/3/${kind}/${data.id}/images`);
	url.searchParams.set("include_image_language", `${(plugin.settings.tmdbLanguage || "en").slice(0, 2)},en,null`);
	const headers: Record<string, string> = { accept: "application/json" };
	if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;
	else url.searchParams.set("api_key", key);
	const res = (await http({ url: url.toString(), headers })).json;
	const size = plugin.settings.tmdbPosterSize || "w500";
	const posters: any[] = (res.posters ?? []).sort((a: any, b: any) => (b.vote_average ?? 0) - (a.vote_average ?? 0)).slice(0, 48);
	return {
		name: "TMDB posters",
		options: posters.map((p) => ({
			url: `${TMDB_IMG}${size}${p.file_path}`,
			thumb: `${TMDB_IMG}w185${p.file_path}`,
			label: [p.iso_639_1 ? p.iso_639_1.toUpperCase() : "no text", p.vote_count ? `★${(p.vote_average ?? 0).toFixed(1)}` : ""].filter(Boolean).join(" · "),
		})),
	};
}

/** Goodreads: the current cover plus other editions' covers from the work's editions page (may be blocked). */
export async function goodreadsCovers(data: MediaData): Promise<CoverGroup> {
	const options: CoverOption[] = [];
	const seen = new Set<string>();
	const add = (url: string, label: string) => {
		if (!url || seen.has(url) || /nophoto/i.test(url)) return;
		seen.add(url);
		options.push({ url, thumb: url, label });
	};
	add(data.cover, "current Goodreads cover");
	let note: string | undefined;
	if (data.workId) {
		try {
			const res = await http({ url: `https://www.goodreads.com/work/editions/${data.workId}?per_page=100`, headers: { Accept: "text/html" } });
			if (res.status !== 200 || !res.text.trim()) throw new Error("blocked");
			// Edition thumbnails look like …/books/1234567890i/12345._SY75_.jpg; drop the size part for the full image.
			const re = /src="(https:\/\/[^"]+\/books\/\d+[a-z]\/\d+)\._[A-Z]{2}\d+_(\.\w+)"/g;
			let m: RegExpExecArray | null;
			while ((m = re.exec(res.text))) add(m[1] + m[2], "Goodreads edition");
		} catch {
			note = "Goodreads' editions page is blocked right now; showing Open Library's editions instead.";
		}
	}
	return { name: "Goodreads", options, note };
}

/** Open Library edition covers, found by ISBN, else by title + author. */
export async function openLibraryCovers(data: MediaData): Promise<CoverGroup> {
	let workKey = "";
	const isbn = String(data.isbn13 || data.isbn || "");
	if (data.provider === "openlibrary") workKey = String(data.id);
	if (!workKey && isbn) {
		try {
			const ed = (await http({ url: `${OL}/isbn/${isbn}.json` })).json;
			workKey = ed?.works?.[0]?.key ?? "";
		} catch {
			/* not on Open Library */
		}
	}
	if (!workKey) {
		const q = encodeURIComponent(`${data.title} ${data.author ?? ""}`.trim());
		const docs: any[] = (await http({ url: `${OL}/search.json?q=${q}&limit=1&fields=key` })).json?.docs ?? [];
		workKey = docs[0]?.key ?? "";
	}
	if (!workKey) return { name: "Open Library editions", options: [], note: "Not found on Open Library." };
	const eds: any[] = (await http({ url: `${OL}${workKey}/editions.json?limit=100` })).json?.entries ?? [];
	// English editions first (stable sort keeps Open Library's order otherwise).
	const isEnglish = (e: any) => (e.languages ?? []).some((l: any) => l.key === "/languages/eng");
	eds.sort((a, b) => Number(isEnglish(b)) - Number(isEnglish(a)));
	const options: CoverOption[] = [];
	const seen = new Set<number>();
	for (const e of eds) {
		const id = (e.covers ?? []).find((c: number) => c > 0);
		if (!id || seen.has(id)) continue;
		seen.add(id);
		const year = String(e.publish_date ?? "").match(/\d{4}/)?.[0] ?? "";
		options.push({
			url: `${OL_COVERS}/${id}-L.jpg`,
			thumb: `${OL_COVERS}/${id}-M.jpg`,
			label: [e.publishers?.[0], year, e.physical_format].filter(Boolean).join(" · ") || "edition",
		});
	}
	return { name: "Open Library editions", options };
}
