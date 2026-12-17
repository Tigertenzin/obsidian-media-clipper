import { http } from "../http";
import { MediaData, MediaType, Provider, SearchResult } from "../types";
import { compact } from "../util";

const API = "https://api.themoviedb.org/3";
const IMG = "https://image.tmdb.org/t/p/";

export interface TmdbOptions {
	apiKey: string;
	language: string;
	posterSize: string;
	includeAdult: boolean;
}

export class TmdbProvider implements Provider {
	id = "tmdb" as const;
	types: MediaType[] = ["movie", "tv"];

	constructor(private opts: () => TmdbOptions) {}

	notReady(): string | null {
		return this.opts().apiKey.trim() ? null : "TMDB needs an API key (Settings → Media Clipper).";
	}

	private async get(path: string, params: Record<string, string> = {}): Promise<any> {
		const { apiKey, language } = this.opts();
		const key = apiKey.trim();
		const url = new URL(API + path);
		for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
		if (language) url.searchParams.set("language", language);
		const headers: Record<string, string> = { accept: "application/json" };
		// Accept either the v4 "API Read Access Token" (a JWT) or the short v3 API key.
		if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;
		else url.searchParams.set("api_key", key);
		return (await http({ url: url.toString(), headers })).json;
	}

	fromUrl(q: string): SearchResult | null {
		const m = q.match(/themoviedb\.org\/(movie|tv)\/(\d+)/);
		if (!m) return null;
		return { provider: "tmdb", mediaType: m[1] as MediaType, id: m[2], title: "TMDB link", subtitle: q };
	}

	async search(query: string, types: MediaType[]): Promise<SearchResult[]> {
		const movie = types.includes("movie");
		const tv = types.includes("tv");
		if (!movie && !tv) return [];
		const adult = String(this.opts().includeAdult);
		let rows: any[];
		if (movie && tv) {
			rows = (await this.get("/search/multi", { query, include_adult: adult })).results ?? [];
			rows = rows.filter((r) => r.media_type === "movie" || r.media_type === "tv");
		} else {
			const t = movie ? "movie" : "tv";
			rows = ((await this.get(`/search/${t}`, { query, include_adult: adult })).results ?? []).map((r: any) => ({ ...r, media_type: t }));
		}
		return rows.map((r) => {
			const title: string = r.title ?? r.name ?? "";
			const original: string = r.original_title ?? r.original_name ?? "";
			return {
				provider: "tmdb",
				mediaType: r.media_type,
				id: String(r.id),
				title,
				year: (r.release_date ?? r.first_air_date ?? "").slice(0, 4) || undefined,
				subtitle: original && original !== title ? original : undefined,
				thumbnail: r.poster_path ? `${IMG}w154${r.poster_path}` : undefined,
				url: `https://www.themoviedb.org/${r.media_type}/${r.id}`,
				altTitles: original && original !== title ? [original] : [],
			};
		});
	}

	async details(r: SearchResult): Promise<MediaData> {
		const { posterSize } = this.opts();
		const kind = r.mediaType === "tv" ? "tv" : "movie";
		const d = await this.get(`/${kind}/${r.id}`, { append_to_response: "credits,external_ids" });
		const names = (xs: any[] | undefined) => (xs ?? []).map((x) => x.name).filter(Boolean);
		const crew: any[] = d.credits?.crew ?? [];
		const crewBy = (...jobs: string[]) => [...new Set(crew.filter((c) => jobs.includes(c.job)).map((c) => c.name))];
		const cast = (d.credits?.cast ?? []).slice(0, 10).map((c: any) => c.name);
		const releaseDate: string = (kind === "movie" ? d.release_date : d.first_air_date) ?? "";

		const common = {
			mediaType: kind as MediaType,
			provider: "tmdb" as const,
			id: String(d.id),
			title: (kind === "movie" ? d.title : d.name) ?? r.title,
			originalTitle: (kind === "movie" ? d.original_title : d.original_name) ?? "",
			url: `https://www.themoviedb.org/${kind}/${d.id}`,
			cover: d.poster_path ? `${IMG}${posterSize || "w500"}${d.poster_path}` : "",
			backdrop: d.backdrop_path ? `${IMG}original${d.backdrop_path}` : "",
			genres: names(d.genres),
			description: d.overview ?? "",
			tagline: d.tagline ?? "",
			year: releaseDate.slice(0, 4),
			releaseDate,
			status: d.status ?? "",
			language: d.original_language ?? "",
			countries: compact<string>((d.production_countries ?? []).map((c: any) => c.name)),
			studios: names(d.production_companies),
			cast,
			tmdbRating: d.vote_average ?? null,
			imdbId: d.imdb_id ?? d.external_ids?.imdb_id ?? "",
		};

		if (kind === "movie") {
			return {
				...common,
				runtime: d.runtime ?? null,
				directors: crewBy("Director"),
				writers: crewBy("Screenplay", "Writer", "Story", "Novel"),
				collection: d.belongs_to_collection?.name ?? "",
				/** Collection name without TMDB's trailing " Collection", e.g. "Dune". */
				seriesName: (d.belongs_to_collection?.name ?? "").replace(/\s+Collection$/i, ""),
				endDate: "",
			};
		}
		const ended = d.status === "Ended" || d.status === "Canceled";
		return {
			...common,
			endDate: ended ? d.last_air_date ?? "" : "",
			lastAirDate: d.last_air_date ?? "",
			seasons: d.number_of_seasons ?? null,
			episodes: d.number_of_episodes ?? null,
			runtime: d.episode_run_time?.[0] ?? null,
			creators: names(d.created_by),
			directors: names(d.created_by),
			networks: names(d.networks),
		};
	}
}
