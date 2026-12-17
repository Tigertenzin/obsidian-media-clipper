/**
 * Read-only check: re-fetch notes that already exist in a vault folder and compare their
 * frontmatter with what the plugin's default templates would produce.
 *   MC_KEYS_FILE=... node test/run.mjs compare "<folder>" [anilistSample=60] [outDir]
 * Writes report.md + report.json to outDir (default test/out).
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import yaml from "js-yaml";
import { AnilistProvider } from "../src/providers/anilist";
import { GoodreadsProvider } from "../src/providers/goodreads";
import { IgdbProvider, IgdbToken } from "../src/providers/igdb";
import { TmdbProvider } from "../src/providers/tmdb";
import { DEFAULT_TEMPLATES } from "../src/template/defaults";
import { renderProps, splitFrontmatter } from "../src/template/note";
import { DEFAULT_SETTINGS } from "../src/settings";
import { processGenres } from "../src/genres";
import { diffProps, PropChange } from "../src/diff";
import { MediaData, Provider, SearchResult } from "../src/types";

const [folder, anilistSampleArg = "60", outDir = "test/out"] = process.argv.slice(2);
const keys: Record<string, string> = {};
for (const line of readFileSync(process.env.MC_KEYS_FILE ?? "/dev/null", "utf8").split("\n")) {
	const m = line.match(/^\s*([A-Z_]+)\s*=\s*(\S*)\s*$/);
	if (m && m[2]) keys[m[1]] = m[2];
}
let token: IgdbToken | null = null;
const providers: Provider[] = [
	new TmdbProvider(() => ({ apiKey: keys.TMDB_API_KEY ?? "", language: "en-US", posterSize: "w500", includeAdult: true })),
	new AnilistProvider(() => ({ titleLanguage: "english", includeAdult: true })),
	new IgdbProvider(() => ({ clientId: keys.TWITCH_CLIENT_ID ?? "", clientSecret: keys.TWITCH_CLIENT_SECRET ?? "", excludeEditions: true }), () => token, async (t) => void (token = t)),
	new GoodreadsProvider(),
];

interface Item { file: string; fm: Record<string, unknown>; result: SearchResult; provider: Provider }
const items: Item[] = [];
for (const f of readdirSync(folder)) {
	if (!f.endsWith(".md")) continue;
	const { fm } = splitFrontmatter(readFileSync(join(folder, f), "utf8"));
	if (!fm) continue;
	let parsed: any;
	try {
		parsed = yaml.load(fm, { schema: yaml.JSON_SCHEMA }) ?? {};
	} catch {
		continue;
	}
	const src = typeof parsed.source === "string" ? parsed.source.trim() : "";
	for (const p of providers) {
		const r = p.fromUrl?.(src);
		if (r) {
			items.push({ file: f, fm: parsed, result: r, provider: p });
			break;
		}
	}
}
// Optional filter: MC_MATCH=regex on the source URL (e.g. "goodreads|anilist.co/anime").
if (process.env.MC_MATCH) {
	const re = new RegExp(process.env.MC_MATCH);
	for (let i = items.length - 1; i >= 0; i--) if (!re.test(String(items[i].fm.source))) items.splice(i, 1);
}
// Sample AniList (rate limit ~30/min); everything else in full.
const anilistSample = Number(anilistSampleArg);
const shuffled = <T,>(xs: T[]) => xs.map((x) => [Math.random(), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
const al = shuffled(items.filter((i) => i.provider.id === "anilist")).slice(0, anilistSample);
const todo = [...items.filter((i) => i.provider.id !== "anilist"), ...al];
console.log(`Found ${items.length} notes with a supported source; checking ${todo.length}.`);

type Stat = { compared: number; same: number; add: number; fill: number; merge: number; change: number; examples: string[] };
const stats: Record<string, Record<string, Stat>> = {};
const errors: string[] = [];
const genreChanges: Record<string, Record<string, number>> = {};

async function check(it: Item) {
	const raw: MediaData = await it.provider.details(it.result);
	const s = DEFAULT_SETTINGS;
	raw.genres = processGenres(raw.genres, raw.provider, { splitTmdb: s.splitTmdbGenres, map: s.genreMap });
	raw.allGenres = [...raw.genres];
	if (s.types[raw.mediaType].genrePicker === "none") raw.genres = [];
	raw.coverUrl = raw.cover;
	const { fm } = splitFrontmatter(DEFAULT_TEMPLATES[raw.mediaType]);
	const rendered = renderProps(fm ?? "", { ...raw });
	const changes = diffProps(rendered, it.fm, { skip: ["source"], onlyIfEmpty: ["cover"] });
	const byKey = new Map<string, PropChange>(changes.map((c) => [c.key, c]));
	const type = raw.mediaType;
	stats[type] ??= {};
	for (const p of rendered) {
		if (!p.isMetadata || p.key === "source" || p.value == null || p.value === "" || (Array.isArray(p.value) && !p.value.length)) continue;
		const st = (stats[type][p.key] ??= { compared: 0, same: 0, add: 0, fill: 0, merge: 0, change: 0, examples: [] });
		st.compared++;
		const c = byKey.get(p.key);
		if (!c) st.same++;
		else {
			st[c.kind]++;
			if ((c.kind === "change" || c.kind === "merge") && st.examples.length < 6)
				st.examples.push(`${it.file}: ${JSON.stringify(c.oldValue)} → ${JSON.stringify(c.newValue)}`);
			if (p.key === "genre" && c.kind === "merge") {
				const old = new Set((c.oldValue as string[]).map((x) => x.toLowerCase()));
				for (const g of c.newValue as string[]) if (!old.has(g.toLowerCase())) ((genreChanges[raw.provider] ??= {})[g] = (genreChanges[raw.provider]?.[g] ?? 0) + 1);
			}
		}
	}
}

// Small worker pool per provider so each source's rate limit is respected.
const limits: Record<string, number> = { tmdb: 6, igdb: 3, goodreads: 1, anilist: 1 };
await Promise.all(
	Object.entries(limits).map(async ([pid, n]) => {
		const queue = todo.filter((i) => i.provider.id === pid);
		let done = 0;
		await Promise.all(
			Array.from({ length: n }, async () => {
				while (queue.length) {
					const it = queue.shift()!;
					try {
						await check(it);
					} catch (e) {
						errors.push(`${pid} · ${it.file}: ${e instanceof Error ? e.message : e}`);
					}
					if (pid === "goodreads") await new Promise((r) => setTimeout(r, 800));
					if (pid === "anilist") await new Promise((r) => setTimeout(r, 2100));
					if (++done % 25 === 0) console.log(`  ${pid}: ${done}`);
				}
			}),
		);
	}),
);

let md = `# Comparison: plugin output vs existing notes\n\nChecked ${todo.length} of ${items.length} notes (AniList sampled: ${al.length}).\n`;
md += "\nColumns: same = already identical · add = property missing from note · fill = property empty in note · merge = list would gain items · change = note has a different value\n";
for (const [type, keysStat] of Object.entries(stats)) {
	md += `\n## ${type}\n\n| property | compared | same | add | fill | merge | change |\n|---|---|---|---|---|---|---|\n`;
	for (const [k, st] of Object.entries(keysStat)) md += `| ${k} | ${st.compared} | ${st.same} | ${st.add} | ${st.fill} | ${st.merge} | ${st.change} |\n`;
	for (const [k, st] of Object.entries(keysStat)) if (st.examples.length) md += `\n**${k}** examples:\n` + st.examples.map((e) => `- ${e}`).join("\n") + "\n";
}
md += `\n## Genres the source has but notes don't\n`;
for (const [p, g] of Object.entries(genreChanges)) md += `- **${p}:** ` + Object.entries(g).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} (${v})`).join(", ") + "\n";
md += `\n## Errors (${errors.length})\n` + errors.map((e) => `- ${e}`).join("\n") + "\n";
writeFileSync(join(outDir, "report.md"), md);
writeFileSync(join(outDir, "report.json"), JSON.stringify({ stats, errors, genreChanges }, null, 1));
console.log(`Report: ${join(outDir, "report.md")}`);
