import { http } from "../http";
import { MediaData, MediaType, Provider, SearchResult } from "../types";
import { htmlToMd, isoDate } from "../util";

const BASE = "https://www.goodreads.com";

/**
 * Goodreads closed its API in 2020. Search uses the site's own autocomplete JSON,
 * and details come from the structured data embedded in each book page
 * (Next.js `__NEXT_DATA__`, with the schema.org JSON-LD block as a fallback).
 * If Goodreads redesigns its pages this is the part that will need fixing.
 */
export class GoodreadsProvider implements Provider {
	id = "goodreads" as const;
	types: MediaType[] = ["book"];

	notReady(): string | null {
		return null;
	}

	fromUrl(q: string): SearchResult | null {
		const m = q.match(/goodreads\.com\/(?:\w+\/)?book\/show\/(\d+)/);
		if (!m) return null;
		return { provider: "goodreads", mediaType: "book", id: m[1], title: "Goodreads link", subtitle: q };
	}

	async search(query: string, types: MediaType[]): Promise<SearchResult[]> {
		if (!types.includes("book")) return [];
		const url = `${BASE}/book/auto_complete?format=json&q=${encodeURIComponent(query)}`;
		const res = await http({ url, headers: { Accept: "application/json" } });
		// Bot protection answers with an empty 202 instead of results.
		if (res.status === 202 || !res.text.trim()) throw new GoodreadsBlocked();
		const rows: any[] = res.json ?? [];
		return rows.map((b) => ({
			provider: "goodreads",
			mediaType: "book",
			id: String(b.bookId),
			title: b.bookTitleBare ?? b.title,
			subtitle: [b.author?.name, b.numPages ? `${b.numPages} pages` : "", b.title !== b.bookTitleBare ? b.title : ""]
				.filter(Boolean)
				.join(" · "),
			thumbnail: b.imageUrl,
			url: BASE + b.bookUrl,
			creator: b.author?.name,
			altTitles: [b.title].filter(Boolean),
			extra: b,
		}));
	}

	async details(r: SearchResult): Promise<MediaData> {
		// Goodreads' bot protection sometimes answers one path with an empty 202 "challenge"
		// while the other still works, so try both, pausing briefly between attempts.
		const paths = [`${BASE}/en/book/show/${r.id}`, `${BASE}/book/show/${r.id}`];
		for (let i = 0; i < paths.length * 2; i++) {
			const url = paths[i % paths.length];
			let res: { status: number; text: string } | null = null;
			try {
				res = await http({ url, headers: { Accept: "text/html" } });
			} catch (e) {
				console.warn("[media-clipper] Goodreads page request failed", e);
			}
			if (res?.status === 200 && res.text.includes("<script")) return parseBookPage(res.text, r.id, `${BASE}/book/show/${r.id}`);
			await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)));
		}
		// The book page is blocked, but a search result has enough to start a note.
		if (r.extra) return basicFromSearch(r);
		throw new GoodreadsBlocked();
	}
}

export class GoodreadsBlocked extends Error {
	constructor() {
		super("Goodreads is blocking automated requests right now. Try again in a few minutes.");
	}
}

/** Basic book info from the search (autocomplete) result, for when the book page is blocked. */
export function basicFromSearch(r: SearchResult): MediaData {
	const b = r.extra ?? {};
	const image = String(b.imageUrl ?? "").replace(/\._[A-Z]{2}\d+_(?=\.\w+$)/, "");
	return {
		mediaType: "book",
		provider: "goodreads",
		id: String(b.bookId ?? r.id),
		title: b.bookTitleBare ?? r.title,
		titleComplete: b.title ?? r.title,
		workId: b.workId ? String(b.workId) : "",
		url: b.bookUrl ? BASE + b.bookUrl : `${BASE}/book/show/${r.id}`,
		cover: image,
		genres: [],
		description: htmlToMd(b.description?.html ?? ""),
		author: b.author?.name ?? "",
		authors: b.author?.name ? [b.author.name] : [],
		pages: b.numPages ?? null,
		year: "",
		goodreadsRating: b.avgRating ? Number(b.avgRating) : null,
		ratingsCount: b.ratingsCount ?? null,
		partial: true,
	};
}

export function parseBookPage(html: string, id: string, url: string): MediaData {
	const next = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
	if (next) {
		const apollo = JSON.parse(next[1])?.props?.pageProps?.apolloState;
		if (apollo) {
			const parsed = fromApollo(apollo, id, url);
			if (parsed) return parsed;
		}
	}
	const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
	if (ld) return fromJsonLd(JSON.parse(ld[1]), id, url);
	throw new Error("Goodreads: couldn't read the book page (layout may have changed).");
}

function fromApollo(apollo: Record<string, any>, id: string, url: string): MediaData | null {
	const deref = (x: any) => (x && x.__ref ? apollo[x.__ref] : x);
	const books = Object.values(apollo).filter((v: any) => v?.__typename === "Book" && v.title);
	const book: any = books.find((b: any) => String(b.legacyId) === id) ?? books[0];
	if (!book) return null;
	const work = deref(book.work) ?? {};
	const details = book.details ?? {};

	const primary = book.primaryContributorEdge;
	const contributors = [primary, ...(book.secondaryContributorEdges ?? [])]
		.filter(Boolean)
		.map((e: any) => ({ role: e.role ?? "", name: deref(e.node)?.name ?? "" }))
		.filter((c) => c.name);
	const authors = contributors.filter((c) => !c.role || /author/i.test(c.role)).map((c) => c.name);

	const series = (book.bookSeries ?? []).map((s: any) => ({ title: deref(s.series)?.title ?? "", position: s.userPosition ?? "" }));
	const firstPublished = work.details?.publicationTime ?? details.publicationTime;
	const editionPublished = details.publicationTime;

	return {
		mediaType: "book",
		provider: "goodreads",
		id: String(book.legacyId ?? id),
		title: book.title,
		workId: work.legacyId ? String(work.legacyId) : "",
		titleComplete: book.titleComplete ?? book.title,
		originalTitle: work.details?.originalTitle ?? "",
		url: book.webUrl ?? url,
		cover: book.imageUrl ?? "",
		genres: (book.bookGenres ?? []).map((g: any) => g.genre?.name).filter(Boolean),
		description: htmlToMd(book.description),
		author: authors[0] ?? contributors[0]?.name ?? "",
		authors: authors.length ? authors : contributors.map((c) => c.name),
		contributors: contributors.map((c) => (c.role && c.role !== "Author" ? `${c.name} (${c.role})` : c.name)),
		pages: details.numPages ?? null,
		format: details.format ?? "",
		publisher: details.publisher ?? "",
		isbn: details.isbn ?? "",
		isbn13: details.isbn13 ?? "",
		asin: details.asin ?? "",
		language: details.language?.name ?? "",
		year: firstPublished ? String(new Date(firstPublished).getUTCFullYear()) : "",
		releaseDate: firstPublished ? isoDate(new Date(firstPublished)) : "",
		editionDate: editionPublished ? isoDate(new Date(editionPublished)) : "",
		series: series[0]?.title ?? "",
		seriesPosition: series[0]?.position ?? "",
		allSeries: series.map((s: any) => (s.position ? `${s.title} #${s.position}` : s.title)),
		goodreadsRating: work.stats?.averageRating ?? null,
		ratingsCount: work.stats?.ratingsCount ?? null,
		awards: (work.details?.awardsWon ?? []).map((a: any) => [a.name, a.category].filter(Boolean).join(" – ")),
		characters: (work.details?.characters ?? []).map((c: any) => c.name),
		places: (work.details?.places ?? []).map((p: any) => p.name),
	};
}

function fromJsonLd(ld: any, id: string, url: string): MediaData {
	const authors = [].concat(ld.author ?? []).map((a: any) => a.name).filter(Boolean);
	return {
		mediaType: "book",
		provider: "goodreads",
		id,
		title: ld.name ?? "",
		url,
		cover: ld.image ?? "",
		genres: [],
		description: "",
		author: authors[0] ?? "",
		authors,
		pages: ld.numberOfPages ?? null,
		format: ld.bookFormat ?? "",
		isbn13: ld.isbn ?? "",
		language: ld.inLanguage ?? "",
		year: "",
		goodreadsRating: ld.aggregateRating?.ratingValue ?? null,
	};
}
