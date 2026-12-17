import { http, HttpError } from "../http";

const API = "https://www.steamgriddb.com/api/v2";

export interface SgdbGame {
	id: number;
	name: string;
	year?: string;
	verified?: boolean;
}

export interface SgdbGrid {
	id: number;
	url: string;
	thumb: string;
	width: number;
	height: number;
	score: number;
	style: string;
	author: string;
}

export interface SgdbOptions {
	apiKey: string;
	dimensions: string;
	nsfw: boolean;
}

/** SteamGridDB: cover art ("grids") for games. */
export class SteamGridDb {
	constructor(private opts: () => SgdbOptions) {}

	ready(): boolean {
		return !!this.opts().apiKey.trim();
	}

	private async get(path: string): Promise<any> {
		const res = await http({
			url: API + path,
			headers: { Authorization: `Bearer ${this.opts().apiKey.trim()}`, Accept: "application/json" },
		});
		const body = res.json;
		if (body.success === false) throw new Error(`SteamGridDB: ${(body.errors ?? []).join(", ")}`);
		return body.data;
	}

	async bySteamAppId(appId: string): Promise<SgdbGame | null> {
		try {
			const g = await this.get(`/games/steam/${encodeURIComponent(appId)}`);
			return g ? toGame(g) : null;
		} catch (e) {
			if (e instanceof HttpError && e.status === 404) return null;
			throw e;
		}
	}

	async search(name: string): Promise<SgdbGame[]> {
		const term = name.replace(/[/\\?#%]/g, " ").trim();
		if (!term) return [];
		try {
			return ((await this.get(`/search/autocomplete/${encodeURIComponent(term)}`)) ?? []).map(toGame);
		} catch (e) {
			if (e instanceof HttpError && e.status === 404) return [];
			throw e;
		}
	}

	/** Best match: exact Steam ID if we have one, otherwise first name match (exact title preferred). */
	async match(name: string, steamAppId?: string): Promise<SgdbGame | null> {
		if (steamAppId) {
			const g = await this.bySteamAppId(steamAppId);
			if (g) return g;
		}
		const results = await this.search(name);
		const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
		return results.find((g) => norm(g.name) === norm(name)) ?? results[0] ?? null;
	}

	async grids(gameId: number): Promise<SgdbGrid[]> {
		const { dimensions, nsfw } = this.opts();
		const params = new URLSearchParams({ types: "static", nsfw: nsfw ? "any" : "false", humor: "any" });
		if (dimensions.trim()) params.set("dimensions", dimensions.replace(/\s/g, ""));
		try {
			const rows: any[] = (await this.get(`/grids/game/${gameId}?${params}`)) ?? [];
			return rows
				.map((g) => ({
					id: g.id,
					url: g.url,
					thumb: g.thumb,
					width: g.width,
					height: g.height,
					score: g.score ?? 0,
					style: g.style ?? "",
					author: g.author?.name ?? "",
				}))
				.sort((a, b) => b.score - a.score);
		} catch (e) {
			if (e instanceof HttpError && e.status === 404) return [];
			throw e;
		}
	}
}

function toGame(g: any): SgdbGame {
	return {
		id: g.id,
		name: g.name,
		year: g.release_date ? String(new Date(g.release_date * 1000).getUTCFullYear()) : undefined,
		verified: g.verified,
	};
}
