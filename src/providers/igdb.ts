import { http, HttpError } from "../http";
import { MediaData, MediaType, Provider, SearchResult } from "../types";
import { isoDate } from "../util";

const API = "https://api.igdb.com/v4";
const TOKEN_URL = "https://id.twitch.tv/oauth2/token";
const IMG = "https://images.igdb.com/igdb/image/upload";
/** IGDB external game source id for Steam. */
const STEAM_SOURCE = 1;
const DETAIL_FIELDS = `name,slug,url,summary,storyline,first_release_date,total_rating,aggregated_rating,
genres.name,themes.name,game_modes.name,player_perspectives.name,platforms.name,franchises.name,collections.name,
involved_companies.developer,involved_companies.publisher,involved_companies.company.name,
cover.image_id,external_games.external_game_source,external_games.category,external_games.uid,game_type.type`;

export interface IgdbOptions {
	clientId: string;
	clientSecret: string;
	excludeEditions: boolean;
}

export interface IgdbToken {
	accessToken: string;
	/** Epoch ms. */
	expiresAt: number;
}

export class IgdbProvider implements Provider {
	id = "igdb" as const;
	types: MediaType[] = ["game"];
	private pending: Promise<string> | null = null;

	constructor(
		private opts: () => IgdbOptions,
		private loadToken: () => IgdbToken | null,
		private saveToken: (t: IgdbToken | null) => Promise<void>,
	) {}

	notReady(): string | null {
		const { clientId, clientSecret } = this.opts();
		return clientId.trim() && clientSecret.trim() ? null : "IGDB needs a Twitch Client ID and Client Secret (Settings → Media Clipper).";
	}

	/** Client-credentials tokens last ~60 days; refresh a day early. */
	private async token(force = false): Promise<string> {
		const cached = this.loadToken();
		if (!force && cached && cached.expiresAt - Date.now() > 24 * 3600 * 1000) return cached.accessToken;
		if (!this.pending) {
			this.pending = (async () => {
				const { clientId, clientSecret } = this.opts();
				const url = `${TOKEN_URL}?client_id=${encodeURIComponent(clientId.trim())}&client_secret=${encodeURIComponent(clientSecret.trim())}&grant_type=client_credentials`;
				const res = (await http({ url, method: "POST" })).json;
				const t = { accessToken: res.access_token, expiresAt: Date.now() + res.expires_in * 1000 };
				await this.saveToken(t);
				return t.accessToken;
			})().finally(() => (this.pending = null));
		}
		return this.pending;
	}

	private async query(endpoint: string, body: string, retried = false): Promise<any[]> {
		const token = await this.token(retried);
		try {
			const res = await http({
				url: `${API}/${endpoint}`,
				method: "POST",
				contentType: "text/plain",
				headers: { "Client-ID": this.opts().clientId.trim(), Authorization: `Bearer ${token}`, Accept: "application/json" },
				body,
			});
			return res.json;
		} catch (e) {
			if (!retried && e instanceof HttpError && e.status === 401) {
				await this.saveToken(null);
				return this.query(endpoint, body, true);
			}
			throw e;
		}
	}

	fromUrl(q: string): SearchResult | null {
		const m = q.match(/igdb\.com\/games\/([a-z0-9-]+)/i);
		if (!m) return null;
		return { provider: "igdb", mediaType: "game", id: `slug:${m[1]}`, title: "IGDB link", subtitle: q };
	}

	async search(query: string, types: MediaType[]): Promise<SearchResult[]> {
		if (!types.includes("game")) return [];
		const q = query.replace(/["\\]/g, " ").trim();
		const where = this.opts().excludeEditions ? "where version_parent = null;" : "";
		const fields = "fields name,slug,url,first_release_date,cover.image_id,platforms.abbreviation,platforms.name,game_type.type,alternative_names.name;";
		let rows = await this.query("games", `search "${q}"; ${fields} ${where} limit 30;`);
		// IGDB's search can miss names it should find (e.g. "Pokemon" for "Pokémon"); fall back to a name-contains lookup.
		if (!rows.length && q.length >= 3) {
			const extra = where ? `& ${where.replace(/^where\s+/, "").replace(/;\s*$/, "")}` : "";
			rows = await this.query("games", `${fields} where (name ~ *"${q}"* | alternative_names.name ~ *"${q}"*) ${extra}; sort total_rating_count desc; limit 30;`);
		}
		return rows.map((g) => {
			const platforms = (g.platforms ?? []).map((p: any) => p.abbreviation ?? p.name).filter(Boolean);
			const type = g.game_type?.type && g.game_type.type !== "Main Game" ? g.game_type.type : "";
			return {
				provider: "igdb",
				mediaType: "game",
				id: String(g.id),
				title: g.name,
				year: g.first_release_date ? String(new Date(g.first_release_date * 1000).getUTCFullYear()) : undefined,
				subtitle: [type, platforms.slice(0, 6).join(", ")].filter(Boolean).join(" · "),
				thumbnail: g.cover?.image_id ? `${IMG}/t_cover_small/${g.cover.image_id}.jpg` : undefined,
				url: g.url,
				altTitles: (g.alternative_names ?? []).map((a: any) => a.name).filter(Boolean),
			};
		});
	}

	async details(r: SearchResult): Promise<MediaData> {
		const where = r.id.startsWith("slug:") ? `where slug = "${r.id.slice(5).replace(/"/g, "")}";` : `where id = ${Number(r.id)};`;
		const rows = await this.query("games", `fields ${DETAIL_FIELDS}; ${where} limit 1;`);
		if (!rows[0]) throw new Error("IGDB: game not found");
		return this.toData(rows[0]);
	}

	/** Many games at once (used by bulk update). Keyed by the result id ("123" or "slug:name"). */
	async detailsMany(results: SearchResult[]): Promise<Map<string, MediaData>> {
		const out = new Map<string, MediaData>();
		const ids = [...new Set(results.filter((r) => !r.id.startsWith("slug:")).map((r) => Number(r.id)))];
		const slugs = [...new Set(results.filter((r) => r.id.startsWith("slug:")).map((r) => r.id.slice(5).replace(/"/g, "")))];
		const run = async (where: string) => {
			for (const g of await this.query("games", `fields ${DETAIL_FIELDS}; where ${where}; limit 500;`)) {
				const d = this.toData(g);
				out.set(String(g.id), d);
				out.set(`slug:${g.slug}`, d);
			}
		};
		for (let i = 0; i < ids.length; i += 200) await run(`id = (${ids.slice(i, i + 200).join(",")})`);
		for (let i = 0; i < slugs.length; i += 200) await run(`slug = (${slugs.slice(i, i + 200).map((s) => `"${s}"`).join(",")})`);
		return out;
	}

	/** Steam app id → IGDB game id, for notes that link to a Steam store page. */
	async gameIdsBySteamAppIds(appIds: string[]): Promise<Map<string, string>> {
		const out = new Map<string, string>();
		const ids = [...new Set(appIds.map((a) => a.replace(/\D/g, "")).filter(Boolean))];
		for (let i = 0; i < ids.length; i += 200) {
			const list = ids.slice(i, i + 200).map((a) => `"${a}"`).join(",");
			const rows = await this.query(
				"external_games",
				`fields game,uid,external_game_source,category; where uid = (${list}) & (external_game_source = ${STEAM_SOURCE} | category = ${STEAM_SOURCE}); limit 500;`,
			);
			for (const r of rows) if (r.game && !out.has(r.uid)) out.set(String(r.uid), String(r.game));
		}
		return out;
	}

	private toData(g: any): MediaData {
		const names = (xs: any[] | undefined) => (xs ?? []).map((x) => x.name).filter(Boolean);
		const companies: any[] = g.involved_companies ?? [];
		const companyNames = (flag: string) => [...new Set(companies.filter((c) => c[flag]).map((c) => c.company?.name).filter(Boolean))] as string[];
		const steam = (g.external_games ?? []).find((x: any) => x.external_game_source === STEAM_SOURCE || x.category === STEAM_SOURCE);
		const release = g.first_release_date ? isoDate(new Date(g.first_release_date * 1000)) : "";
		const igdbCover = g.cover?.image_id ? `${IMG}/t_cover_big_2x/${g.cover.image_id}.jpg` : "";
		return {
			mediaType: "game",
			provider: "igdb",
			id: String(g.id),
			title: g.name,
			url: g.url ?? `https://www.igdb.com/games/${g.slug}`,
			cover: igdbCover,
			coverIgdb: igdbCover,
			genres: names(g.genres),
			themes: names(g.themes),
			gameModes: names(g.game_modes),
			perspectives: names(g.player_perspectives),
			platforms: names(g.platforms),
			franchises: names(g.franchises),
			series: names(g.collections),
			/** Franchise if IGDB has one, otherwise the series (collection). */
			franchise: names(g.franchises)[0] ?? names(g.collections)[0] ?? "",
			developers: companyNames("developer"),
			publishers: companyNames("publisher"),
			description: g.summary ?? "",
			storyline: g.storyline ?? "",
			year: release.slice(0, 4),
			releaseDate: release,
			gameType: g.game_type?.type ?? "",
			steamAppId: steam?.uid ?? "",
			igdbRating: g.total_rating != null ? Math.round(g.total_rating) : null,
			criticRating: g.aggregated_rating != null ? Math.round(g.aggregated_rating) : null,
		};
	}
}
