import { MediaData } from "./types";

export interface GenreOptions {
	/** Split TMDB's combined TV genres: "Sci-Fi & Fantasy" → "Sci-Fi", "Fantasy". */
	splitTmdb: boolean;
	/** One rename per line, "From: To". An empty "To" removes the genre. */
	map: string;
}

export function parseGenreMap(text: string): Map<string, string> {
	const map = new Map<string, string>();
	for (const line of text.split("\n")) {
		const m = line.match(/^\s*(.+?)\s*(?::|=>|->)\s*(.*?)\s*$/);
		if (m && m[1]) map.set(m[1].toLowerCase(), m[2]);
	}
	return map;
}

export function processGenres(genres: string[], provider: MediaData["provider"], opts: GenreOptions): string[] {
	let out = genres.map((g) => g.trim()).filter(Boolean);
	if (opts.splitTmdb && provider === "tmdb") out = out.flatMap((g) => g.split(/\s+&\s+/));
	const map = parseGenreMap(opts.map);
	if (map.size) out = out.map((g) => (map.has(g.toLowerCase()) ? (map.get(g.toLowerCase()) as string) : g));
	const seen = new Set<string>();
	return out.filter((g) => {
		const k = g.toLowerCase();
		if (!g || seen.has(k)) return false;
		seen.add(k);
		return true;
	});
}
