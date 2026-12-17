import { http } from "../http";
import { MediaData, MediaType, Provider, SearchResult } from "../types";
import { fuzzyDate, htmlToMd } from "../util";

const API = "https://graphql.anilist.co";

export type TitleLanguage = "english" | "romaji" | "native";

export interface AnilistOptions {
	titleLanguage: TitleLanguage;
	includeAdult: boolean;
	/** Add an "Adult" genre to entries AniList flags as adult. */
	adultGenre?: boolean;
}

const FORMAT_LABELS: Record<string, string> = {
	TV: "TV",
	TV_SHORT: "TV Short",
	MOVIE: "Movie",
	SPECIAL: "Special",
	OVA: "OVA",
	ONA: "ONA",
	MUSIC: "Music",
	MANGA: "Manga",
	NOVEL: "Light Novel",
	ONE_SHOT: "One Shot",
};

/** Matches the values already used in the vault's `PublicationStatus` property. */
const STATUS_LABELS: Record<string, string> = {
	FINISHED: "Finished",
	RELEASING: "Releasing",
	NOT_YET_RELEASED: "Not Yet Released",
	CANCELLED: "Cancelled",
	HIATUS: "Hiatus",
};

const SEARCH_QUERY = `
query ($search: String, $type: MediaType, $isAdult: Boolean) {
  Page(perPage: 25) {
    media(search: $search, type: $type, isAdult: $isAdult, sort: SEARCH_MATCH) {
      id type format status(version: 2) episodes chapters siteUrl
      title { romaji english native }
      synonyms
      startDate { year }
      coverImage { medium large }
    }
  }
}`;

const MEDIA_FIELDS = `
    id idMal type format status(version: 2) countryOfOrigin source(version: 3) isAdult siteUrl
    description(asHtml: true)
    title { romaji english native }
    synonyms
    startDate { year month day }
    endDate { year month day }
    season seasonYear episodes duration chapters volumes
    genres averageScore meanScore
    coverImage { extraLarge large color }
    bannerImage
    tags { name rank isMediaSpoiler isGeneralSpoiler }
    studios(isMain: true) { nodes { name } }
    staff(perPage: 10, sort: RELEVANCE) { edges { role node { name { full } } } }`;

const DETAILS_QUERY = `query ($id: Int) { Media(id: $id) { ${MEDIA_FIELDS} } }`;
const MANY_QUERY = `query ($ids: [Int], $perPage: Int) { Page(perPage: $perPage) { media(id_in: $ids) { ${MEDIA_FIELDS} } } }`;
/** AniList limits query complexity, so batches stay modest. */
const BATCH = 25;

export class AnilistProvider implements Provider {
	id = "anilist" as const;
	types: MediaType[] = ["anime", "manga"];

	constructor(private opts: () => AnilistOptions) {}

	notReady(): string | null {
		return null;
	}

	private async gql(query: string, variables: Record<string, unknown>): Promise<any> {
		const res = await http({
			url: API,
			method: "POST",
			contentType: "application/json",
			headers: { Accept: "application/json" },
			body: JSON.stringify({ query, variables }),
		});
		const body = res.json;
		if (body.errors?.length) throw new Error(`AniList: ${body.errors[0].message}`);
		return body.data;
	}

	private pickTitle(t: { romaji?: string; english?: string; native?: string }): string {
		const pref = this.opts().titleLanguage;
		return t[pref] || t.english || t.romaji || t.native || "";
	}

	fromUrl(q: string): SearchResult | null {
		const m = q.match(/anilist\.co\/(anime|manga)\/(\d+)/);
		if (!m) return null;
		return { provider: "anilist", mediaType: m[1] as MediaType, id: m[2], title: "AniList link", subtitle: q };
	}

	async search(query: string, types: MediaType[]): Promise<SearchResult[]> {
		const anime = types.includes("anime");
		const manga = types.includes("manga");
		if (!anime && !manga) return [];
		const vars: Record<string, unknown> = { search: query };
		if (anime !== manga) vars.type = anime ? "ANIME" : "MANGA";
		if (!this.opts().includeAdult) vars.isAdult = false;
		const data = await this.gql(SEARCH_QUERY, vars);
		return (data.Page.media as any[]).map((m) => {
			const mediaType: MediaType = m.type === "ANIME" ? "anime" : "manga";
			const bits = [FORMAT_LABELS[m.format] ?? m.format, STATUS_LABELS[m.status]];
			if (m.episodes) bits.push(`${m.episodes} eps`);
			if (m.chapters) bits.push(`${m.chapters} ch`);
			const alt = m.title.romaji && m.title.romaji !== this.pickTitle(m.title) ? m.title.romaji : "";
			return {
				provider: "anilist",
				mediaType,
				id: String(m.id),
				title: this.pickTitle(m.title),
				year: m.startDate?.year ? String(m.startDate.year) : undefined,
				subtitle: [bits.filter(Boolean).join(" · "), alt].filter(Boolean).join(" — "),
				thumbnail: m.coverImage?.medium ?? m.coverImage?.large,
				url: m.siteUrl,
				altTitles: [m.title.english, m.title.romaji, m.title.native, ...(m.synonyms ?? [])].filter(Boolean),
			};
		});
	}

	async details(r: SearchResult): Promise<MediaData> {
		const { Media: m } = await this.gql(DETAILS_QUERY, { id: Number(r.id) });
		return this.toData(m);
	}

	/** Many entries at once (used by bulk update). Keyed by AniList id. */
	async detailsMany(results: SearchResult[]): Promise<Map<string, MediaData>> {
		const out = new Map<string, MediaData>();
		const ids = [...new Set(results.map((r) => Number(r.id)))];
		for (let i = 0; i < ids.length; i += BATCH) {
			const chunk = ids.slice(i, i + BATCH);
			const data = await this.gql(MANY_QUERY, { ids: chunk, perPage: BATCH });
			for (const m of data.Page.media ?? []) out.set(String(m.id), this.toData(m));
		}
		return out;
	}

	private toData(m: any): MediaData {
		const mediaType: MediaType = m.type === "ANIME" ? "anime" : "manga";
		const staffEdges: { role: string; node: { name: { full: string } } }[] = m.staff?.edges ?? [];
		const staffWith = (re: RegExp) => [...new Set(staffEdges.filter((e) => re.test(e.role)).map((e) => e.node.name.full))];
		const tags: any[] = m.tags ?? [];
		const startDate = fuzzyDate(m.startDate);
		return {
			mediaType,
			provider: "anilist",
			id: String(m.id),
			idMal: m.idMal ?? null,
			title: this.pickTitle(m.title),
			titleEnglish: m.title.english ?? "",
			titleRomaji: m.title.romaji ?? "",
			titleNative: m.title.native ?? "",
			synonyms: m.synonyms ?? [],
			url: m.siteUrl,
			cover: m.coverImage?.extraLarge ?? m.coverImage?.large ?? "",
			banner: m.bannerImage ?? "",
			genres: [...(m.genres ?? []), ...(m.isAdult && this.opts().adultGenre && !(m.genres ?? []).includes("Adult") ? ["Adult"] : [])],
			tagsAnilist: tags.filter((t) => !t.isMediaSpoiler && !t.isGeneralSpoiler && t.rank >= 60).map((t) => t.name),
			description: htmlToMd(m.description),
			year: m.startDate?.year ? String(m.startDate.year) : "",
			releaseDate: startDate,
			startDate,
			endDate: fuzzyDate(m.endDate),
			status: STATUS_LABELS[m.status] ?? m.status ?? "",
			format: FORMAT_LABELS[m.format] ?? m.format ?? "",
			source: m.source ? titleCase(m.source) : "",
			country: m.countryOfOrigin ?? "",
			isAdult: !!m.isAdult,
			season: m.season ? titleCase(m.season) : "",
			seasonYear: m.seasonYear ?? null,
			episodes: m.episodes ?? null,
			episodeDuration: m.duration ?? null,
			chapters: m.chapters ?? null,
			volumes: m.volumes ?? null,
			studios: (m.studios?.nodes ?? []).map((s: any) => s.name),
			authors: staffWith(/story|original creator|author/i),
			artists: staffWith(/art/i),
			staff: [...new Set(staffEdges.map((e) => e.node.name.full))],
			averageScore: m.averageScore ?? null,
		};
	}
}

function titleCase(s: string): string {
	return s
		.toLowerCase()
		.split("_")
		.map((w) => w.charAt(0).toUpperCase() + w.slice(1))
		.join(" ");
}
