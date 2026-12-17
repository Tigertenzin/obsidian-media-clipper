/**
 * Live check against the real APIs. Keys come from KEY=value lines in the file named by
 * MC_KEYS_FILE (e.g. the project note in the vault), or from environment variables.
 *   MC_KEYS_FILE="/path/to/note.md" npm run test:live [-- type query]
 * Sources without keys are skipped. Rendered notes are written to test/out/.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { AnilistProvider } from "../src/providers/anilist";
import { GoodreadsProvider } from "../src/providers/goodreads";
import { IgdbProvider, IgdbToken } from "../src/providers/igdb";
import { SteamGridDb } from "../src/providers/steamgriddb";
import { TmdbProvider } from "../src/providers/tmdb";
import { DEFAULT_TEMPLATES } from "../src/template/defaults";
import { renderNote } from "../src/template/note";
import { render } from "../src/template/engine";
import { DEFAULT_SETTINGS } from "../src/settings";
import { MediaType, Provider } from "../src/types";

const keys: Record<string, string> = {};
if (process.env.MC_KEYS_FILE) {
	for (const line of readFileSync(process.env.MC_KEYS_FILE, "utf8").split("\n")) {
		const m = line.match(/^\s*([A-Z_]+)\s*=\s*(\S*)\s*$/);
		if (m && m[2]) keys[m[1]] = m[2];
	}
}
const key = (k: string) => process.env[k] ?? keys[k] ?? "";

let token: IgdbToken | null = null;
const tmdb = new TmdbProvider(() => ({ apiKey: key("TMDB_API_KEY"), language: "en-US", posterSize: "w500", includeAdult: false }));
const anilist = new AnilistProvider(() => ({ titleLanguage: "english", includeAdult: false }));
const igdb = new IgdbProvider(
	() => ({ clientId: key("TWITCH_CLIENT_ID"), clientSecret: key("TWITCH_CLIENT_SECRET"), excludeEditions: true }),
	() => token,
	async (t) => void (token = t),
);
const goodreads = new GoodreadsProvider();
const sgdb = new SteamGridDb(() => ({ apiKey: key("STEAMGRIDDB_API_KEY"), dimensions: "600x900", nsfw: false }));

const cases: [MediaType, Provider, string][] = [
	["movie", tmdb, "Dune Part Two"],
	["tv", tmdb, "Severance"],
	["anime", anilist, "Frieren"],
	["manga", anilist, "365 Days to the Wedding"],
	["game", igdb, "Hades II"],
	["book", goodreads, "Project Hail Mary"],
];

const [onlyType, ...q] = process.argv.slice(2);
let failed = 0;
for (const [type, provider, defaultQuery] of cases) {
	if (onlyType && onlyType !== type) continue;
	const query = q.length ? q.join(" ") : defaultQuery;
	const why = provider.notReady();
	if (why) {
		console.log(`– ${type}: skipped (${why})`);
		continue;
	}
	try {
		const results = await provider.search(query, [type]);
		console.log(`\n=== ${type} · ${provider.id} · "${query}" → ${results.length} results`);
		for (const r of results.slice(0, 3)) console.log(`   ${r.title} (${r.year ?? "?"}) — ${r.subtitle ?? ""}${r.thumbnail ? "" : "  [no thumb]"}`);
		if (!results.length) throw new Error("no results");
		const data = await provider.details(results[0]);
		if (type === "game") {
			if (sgdb.ready()) {
				const g = await sgdb.match(data.title, (data.steamAppId as string) || undefined);
				const grids = g ? await sgdb.grids(g.id) : [];
				console.log(`   SteamGridDB: ${g ? `${g.name} (#${g.id}, via ${data.steamAppId ? "Steam app " + data.steamAppId : "name"})` : "no match"} · ${grids.length} covers`);
				if (grids[0]) data.cover = grids[0].url;
			} else console.log("   SteamGridDB: skipped (no key)");
		}
		data.allGenres = data.genres;
		data.coverUrl = data.cover;
		const name = render(DEFAULT_SETTINGS.types[type].fileName, data);
		const note = renderNote(DEFAULT_TEMPLATES[type], data);
		writeFileSync(`test/out/${type}.md`, note.text);
		console.log(`   file name: ${name}.md`);
		console.log(note.text.split("\n").map((l) => "   | " + l).join("\n").slice(0, 1600));
	} catch (e) {
		failed++;
		console.error(`✗ ${type}: ${e instanceof Error ? e.stack : e}`);
	}
}
process.exit(failed ? 1 : 0);
