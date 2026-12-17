/** Read-only: runs the plugin's real bulk scan over a vault folder using a fake app. */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import yaml from "js-yaml";
import { TFile, TFolder } from "obsidian";
import { AnilistProvider } from "../src/providers/anilist";
import { GoodreadsProvider } from "../src/providers/goodreads";
import { IgdbProvider, IgdbToken } from "../src/providers/igdb";
import { TmdbProvider } from "../src/providers/tmdb";
import { SteamGridDb } from "../src/providers/steamgriddb";
import { mergeSettings } from "../src/settings";
import { collectNotes, scanNotes } from "../src/bulk";
import { MEDIA_TYPES, MediaType } from "../src/types";

const [vault, folder, typesArg] = process.argv.slice(2);
const keys: Record<string, string> = {};
for (const l of readFileSync(process.env.MC_KEYS_FILE ?? "/dev/null", "utf8").split("\n")) {
	const m = l.match(/^\s*([A-Z_]+)\s*=\s*(\S*)\s*$/);
	if (m && m[2]) keys[m[1]] = m[2];
}
const settings = mergeSettings(JSON.parse(readFileSync(join(vault, ".obsidian/plugins/media-clipper/data.json"), "utf8")));
const files: TFile[] = [];
const fmByPath = new Map<string, any>();
const walk = (dir: string) => {
	for (const n of readdirSync(dir)) {
		const p = join(dir, n);
		if (statSync(p).isDirectory()) walk(p);
		else if (n.endsWith(".md")) {
			const f = new TFile();
			f.path = relative(vault, p);
			f.basename = n.slice(0, -3);
			const parent = new TFolder();
			parent.path = relative(vault, dir);
			f.parent = parent;
			files.push(f);
			const m = readFileSync(p, "utf8").match(/^---\n([\s\S]*?)\n---/);
			try { if (m) fmByPath.set(f.path, yaml.load(m[1], { schema: yaml.JSON_SCHEMA })); } catch {}
		}
	}
};
walk(join(vault, folder));
const app: any = {
	vault: {
		getMarkdownFiles: () => files,
		getAbstractFileByPath: (p: string) => {
			try { const f = new TFile(); f.path = p; readFileSync(join(vault, p)); return f; } catch { return null; }
		},
		read: (f: TFile) => readFileSync(join(vault, f.path), "utf8"),
		create: async () => { throw new Error("read-only test"); },
		createFolder: async () => { throw new Error("read-only test"); },
	},
	metadataCache: { getFileCache: (f: TFile) => ({ frontmatter: fmByPath.get(f.path) }) },
};
let tok: IgdbToken | null = null;
const plugin: any = {
	app,
	settings,
	providers: {
		tmdb: new TmdbProvider(() => ({ apiKey: keys.TMDB_API_KEY, language: "en-US", posterSize: "w500", includeAdult: true })),
		anilist: new AnilistProvider(() => ({ titleLanguage: settings.anilistTitleLanguage, includeAdult: true })),
		igdb: new IgdbProvider(() => ({ clientId: keys.TWITCH_CLIENT_ID, clientSecret: keys.TWITCH_CLIENT_SECRET, excludeEditions: true }), () => tok, async (t) => void (tok = t)),
		goodreads: new GoodreadsProvider(),
	},
	sgdb: new SteamGridDb(() => ({ apiKey: keys.STEAMGRIDDB_API_KEY, dimensions: "600x900", nsfw: false })),
};
const types = new Set<MediaType>((typesArg ? typesArg.split(",") : MEDIA_TYPES) as MediaType[]);
const { items, withoutSource } = collectNotes(plugin, folder, true, types);
console.log(`${items.length} notes with source links (${withoutSource} without). Scanning…`);
const t0 = Date.now();
let last = 0;
await scanNotes(plugin, items, {
	includeDiffs: false,
	cancelled: () => false,
	onProgress: (d, t) => { if (d - last >= 200 || d === t) { last = d; console.log(`  ${d}/${t} · ${Math.round((Date.now() - t0) / 1000)}s`); } },
});
const withChanges = items.filter((i) => i.changes.length);
const errs = items.filter((i) => i.error);
const byKey: Record<string, number> = {};
for (const i of withChanges) for (const c of i.changes) byKey[`${i.result.mediaType}.${c.key}`] = (byKey[`${i.result.mediaType}.${c.key}`] ?? 0) + 1;
console.log(`\nDone in ${Math.round((Date.now() - t0) / 1000)}s: ${withChanges.length} notes with updates, ${errs.length} errors`);
console.log(byKey);
for (const i of withChanges.slice(0, 4)) console.log(` - ${i.file.basename}: ` + i.changes.map((c) => `${c.key}=${JSON.stringify(c.newValue)}`).join("; ").slice(0, 200));
for (const e of errs.slice(0, 10)) console.log(` ! ${e.file.basename}: ${e.error}`);
