import { http } from "../http";
import { MediaData, MediaType, Provider, SearchResult } from "../types";
import { htmlToMd } from "../util";

const BASE = "https://openlibrary.org";
const COVERS = "https://covers.openlibrary.org/b/id";

/**
 * Backup book source, used only when Goodreads is blocking requests. It has a real API,
 * but less data (no curated genres), so notes made from it are meant to be switched to
 * Goodreads later with "Update metadata" or "Bulk match by search".
 */
export class OpenLibraryProvider implements Provider {
	id = "openlibrary" as const;
	types: MediaType[] = ["book"];

	notReady(): string | null {
		return null;
	}

	fromUrl(q: string): SearchResult | null {
		const m = q.match(/openlibrary\.org\/works\/(OL\d+W)/i);
		if (!m) return null;
		return { provider: "openlibrary", mediaType: "book", id: `/works/${m[1]}`, title: "Open Library link", subtitle: q };
	}

	async search(query: string, types: MediaType[]): Promise<SearchResult[]> {
		if (!types.includes("book")) return [];
		const fields = "key,title,author_name,first_publish_year,cover_i,number_of_pages_median,isbn";
		const url = `${BASE}/search.json?q=${encodeURIComponent(query)}&limit=20&fields=${fields}`;
		const docs: any[] = (await http({ url, headers: { Accept: "application/json" } })).json?.docs ?? [];
		return docs.map((d) => ({
			provider: "openlibrary",
			mediaType: "book",
			id: d.key,
			title: d.title,
			year: d.first_publish_year ? String(d.first_publish_year) : undefined,
			subtitle: [d.author_name?.[0], d.number_of_pages_median ? `${d.number_of_pages_median} pages` : ""].filter(Boolean).join(" · "),
			thumbnail: d.cover_i ? `${COVERS}/${d.cover_i}-M.jpg` : undefined,
			url: BASE + d.key,
			creator: d.author_name?.[0],
			extra: d,
		}));
	}

	async details(r: SearchResult): Promise<MediaData> {
		const work = (await http({ url: `${BASE}${r.id}.json`, headers: { Accept: "application/json" } })).json;
		let doc: any = r.extra;
		if (!doc) {
			// Opened from a link: get the search-index fields (authors, year, pages) for this work.
			const key = String(r.id).replace("/works/", "");
			const url = `${BASE}/search.json?q=key:/works/${key}&fields=key,title,author_name,first_publish_year,cover_i,number_of_pages_median,isbn`;
			doc = (await http({ url })).json?.docs?.[0] ?? {};
		}
		const desc = typeof work.description === "string" ? work.description : work.description?.value ?? "";
		const authors: string[] = doc.author_name ?? [];
		const cover = work.covers?.find((c: number) => c > 0) ?? doc.cover_i;
		const isbns: string[] = doc.isbn ?? [];
		const year = doc.first_publish_year ? String(doc.first_publish_year) : String(work.first_publish_date ?? "").match(/\d{4}/)?.[0] ?? "";
		return {
			mediaType: "book",
			provider: "openlibrary",
			id: r.id,
			title: work.title ?? doc.title ?? r.title,
			url: BASE + r.id,
			cover: cover ? `${COVERS}/${cover}-L.jpg` : "",
			// Open Library subjects are messy; offered to the genre picker, not used by default.
			genres: (work.subjects ?? []).filter((s: string) => !s.includes(":") && s.length < 30).slice(0, 12),
			description: htmlToMd(desc.replace(/\r?\n/g, "<br>")),
			author: authors[0] ?? "",
			authors,
			pages: doc.number_of_pages_median ?? null,
			isbn13: isbns.find((i) => i.length === 13) ?? "",
			isbn: isbns.find((i) => i.length === 10) ?? "",
			year,
			releaseDate: "",
			partial: true,
		};
	}
}
