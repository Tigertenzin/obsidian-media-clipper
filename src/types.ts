export type MediaType = "movie" | "tv" | "anime" | "manga" | "game" | "book";

export const MEDIA_TYPES: MediaType[] = ["movie", "tv", "anime", "manga", "game", "book"];

export const MEDIA_LABELS: Record<MediaType, string> = {
	movie: "Movie",
	tv: "TV series",
	anime: "Anime",
	manga: "Manga",
	game: "Game",
	book: "Book",
};

export type ProviderId = "tmdb" | "anilist" | "igdb" | "goodreads" | "openlibrary";

export const PROVIDER_NAMES: Record<ProviderId, string> = {
	tmdb: "TMDB",
	anilist: "AniList",
	igdb: "IGDB",
	goodreads: "Goodreads",
	openlibrary: "Open Library",
};

/** One row in the search results list. */
export interface SearchResult {
	provider: ProviderId;
	mediaType: MediaType;
	id: string;
	title: string;
	year?: string;
	/** Short extra info: author, platforms, format, original title... */
	subtitle?: string;
	thumbnail?: string;
	url?: string;
	/** Other names (romaji, original title, alternative names) — used to score automatic matches. */
	altTitles?: string[];
	/** Author / creator, when the search returns one. */
	creator?: string;
	/** Raw search data a provider can fall back on if the details page can't be loaded. */
	extra?: any;
}

/**
 * Everything a template can use. Keys are template variables (`{{title}}`, `{{genres}}`...).
 * Values are strings, numbers, string arrays, or null when unknown.
 */
export type MediaData = {
	mediaType: MediaType;
	provider: ProviderId;
	id: string;
	title: string;
	url: string;
	cover: string;
	genres: string[];
	description: string;
	year: string;
	[key: string]: unknown;
};

export interface Provider {
	id: ProviderId;
	types: MediaType[];
	/** Returns a human-readable reason when the provider can't be used (missing key...), else null. */
	notReady(): string | null;
	search(query: string, types: MediaType[]): Promise<SearchResult[]>;
	/** Recognise a pasted URL for this provider and turn it into a result. */
	fromUrl?(query: string): SearchResult | null;
	details(result: SearchResult): Promise<MediaData>;
	/** Batch lookup for bulk update, keyed by result id. Providers without it are fetched one by one. */
	detailsMany?(results: SearchResult[]): Promise<Map<string, MediaData>>;
}
