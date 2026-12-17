/**
 * Matching notes that have no usable source link to an entry on a supported site:
 * work out the media type from tags, a search query (and year/author hints) from the
 * note's name, then score search results.
 */
import { MEDIA_TYPES, MediaType, SearchResult } from "./types";

export type Confidence = "exact" | "high" | "medium" | "low" | "none";
export const CONFIDENCE_RANK: Record<Confidence, number> = { exact: 4, high: 3, medium: 2, low: 1, none: 0 };

export interface NameHints {
	query: string;
	year?: string;
	author?: string;
}

/** "tag: type" per line → ordered list (first match wins, so put "anime" before "tvseries"). */
export function parseTagMap(text: string): [string, MediaType][] {
	const out: [string, MediaType][] = [];
	for (const line of text.split("\n")) {
		const m = line.match(/^\s*#?([^:#]+?)\s*:\s*(\w+)\s*$/);
		if (m && (MEDIA_TYPES as string[]).includes(m[2].toLowerCase())) out.push([m[1].toLowerCase(), m[2].toLowerCase() as MediaType]);
	}
	return out;
}

export function noteTags(fm: Record<string, unknown>): string[] {
	const raw = fm.tags ?? fm.tag;
	const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,\s]+/) : [];
	return list.map((t) => String(t).replace(/^#/, "").toLowerCase()).filter(Boolean);
}

export function parseTagList(text: string): Set<string> {
	return new Set(text.split(/[,\n]/).map((t) => t.trim().replace(/^#/, "").toLowerCase()).filter(Boolean));
}

export function inferType(fm: Record<string, unknown>, map: [string, MediaType][], skip?: Set<string>): MediaType | null {
	const tags = new Set(noteTags(fm));
	if (skip) for (const t of tags) if (skip.has(t)) return null;
	for (const [tag, type] of map) if (tags.has(tag)) return type;
	return null;
}

/** Search query and hints from a note's file name and frontmatter. */
export function nameHints(basename: string, type: MediaType, fm: Record<string, unknown> = {}): NameHints {
	let name = basename;
	let author: string | undefined;
	if (type === "book") {
		const i = name.toLowerCase().lastIndexOf(" by ");
		if (i > 0) {
			author = name.slice(i + 4).trim();
			name = name.slice(0, i);
		}
	}
	let year: string | undefined;
	// Take a "(2021)" year, then drop every (...) / [...] part: "(Season 1)", "(Anime)", "(Series, 1)".
	name = name.replace(/[([](\d{4})[)\]]/g, (_, y) => {
		year = y;
		return " ";
	});
	name = name.replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
	if (!year) {
		for (const k of ["publish_date", "releaseDate", "seriesStartDate", "year"]) {
			const m = String(fm[k] ?? "").match(/\b(1[89]\d\d|20\d\d)\b/);
			if (m) {
				year = m[1];
				break;
			}
		}
	}
	return { query: name, year, author };
}

export function normTitle(s: string): string {
	return s
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/&/g, " and ")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.replace(/^the /, "")
		.trim();
}

/** 0..1 similarity (1 = same after normalising), Dice coefficient on letter pairs. */
export function similarity(a: string, b: string): number {
	const x = normTitle(a);
	const y = normTitle(b);
	if (!x || !y) return 0;
	if (x === y) return 1;
	const pairs = (s: string) => {
		const p: string[] = [];
		const t = s.replace(/ /g, "");
		for (let i = 0; i < t.length - 1; i++) p.push(t.slice(i, i + 2));
		return p;
	};
	const px = pairs(x);
	const py = pairs(y);
	if (!px.length || !py.length) return 0;
	const counts = new Map<string, number>();
	for (const p of px) counts.set(p, (counts.get(p) ?? 0) + 1);
	let hit = 0;
	for (const p of py) {
		const n = counts.get(p) ?? 0;
		if (n > 0) {
			hit++;
			counts.set(p, n - 1);
		}
	}
	return (2 * hit) / (px.length + py.length);
}

export interface ScoredMatch {
	result: SearchResult;
	score: number;
	confidence: Confidence;
	why: string;
}

/** Picks the best search result for a note and says how sure it is. */
export function pickBest(results: SearchResult[], hints: NameHints): ScoredMatch | null {
	if (!results.length) return null;
	const scored = results.map((r) => {
		const titleScore = Math.max(...[r.title, ...(r.altTitles ?? [])].map((t) => similarity(hints.query, t)));
		let score = titleScore;
		const notes: string[] = [titleScore === 1 ? "same title" : `title ${Math.round(titleScore * 100)}%`];
		let penalty = false;
		if (hints.year && r.year) {
			const d = Math.abs(Number(hints.year) - Number(r.year));
			if (d === 0) {
				score += 0.1;
				notes.push("same year");
			} else if (d > 1) {
				score -= 0.25;
				penalty = true;
				notes.push(`year ${r.year} ≠ ${hints.year}`);
			}
		}
		if (hints.author && r.creator) {
			const a = Math.max(similarity(hints.author, r.creator), r.creator.toLowerCase().includes(hints.author.toLowerCase()) ? 1 : 0);
			if (a >= 0.8) {
				score += 0.1;
				notes.push("same author");
			} else {
				score -= 0.3;
				penalty = true;
				notes.push(`author ${r.creator}`);
			}
		}
		return { result: r, score, titleScore, penalty, why: notes.join(", ") };
	});
	scored.sort((a, b) => b.score - a.score);
	const best = scored[0];
	const runnerUp = scored[1];
	// Two equally good candidates (e.g. a remake with the same name and no year to tell them apart) → not sure.
	// (Several editions of one book — same title and author, no differing year — aren't a real tie.)
	const sameWork =
		!!runnerUp &&
		!!best.result.creator &&
		normTitle(best.result.creator) === normTitle(runnerUp.result.creator ?? "") &&
		(!best.result.year || !runnerUp.result.year || best.result.year === runnerUp.result.year);
	const ambiguous = !!runnerUp && runnerUp.titleScore === 1 && best.score - runnerUp.score < 0.05 && !sameWork;
	let confidence: Confidence;
	if (best.titleScore === 1 && !best.penalty && !ambiguous) confidence = "high";
	else if (best.titleScore === 1 && !best.penalty) confidence = "medium";
	else if (best.score >= 0.85 && !ambiguous) confidence = "medium";
	else if (best.score >= 0.6) confidence = "low";
	else confidence = "none";
	return { result: best.result, score: best.score, confidence, why: best.why + (ambiguous ? ", several similar results" : "") };
}

/**
 * Searches to try, best first: books with the author added, then the plain name,
 * without accents ("Pokémon" → "Pokemon"), and the part before " - " / ": ".
 */
export function queryVariants(h: NameHints, type: MediaType): string[] {
	const base = h.query.replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').trim();
	const out: string[] = [base];
	if (type === "book" && h.author) out.push(`${base} ${h.author}`);
	const plain = base.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
	if (plain !== base) out.push(plain);
	const head = plain.split(/\s+-\s+|:\s+/)[0].trim();
	if (head !== plain && head.length >= 4) out.push(head);
	return [...new Set(out)];
}

/** Links to other sites that can be turned into an exact match. */
export function knownLink(url: string): { kind: "steam"; appId: string } | { kind: "rawg"; slug: string } | null {
	const steam = url.match(/store\.steampowered\.com\/app\/(\d+)/);
	if (steam) return { kind: "steam", appId: steam[1] };
	const rawg = url.match(/rawg\.io\/games\/([a-z0-9-]+)/i);
	if (rawg) return { kind: "rawg", slug: rawg[1].toLowerCase() };
	return null;
}
