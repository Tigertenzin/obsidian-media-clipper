import assert from "node:assert/strict";
import { render, renderValue } from "../src/template/engine";
import { renderNote } from "../src/template/note";
import { DEFAULT_TEMPLATES } from "../src/template/defaults";
import { renderProps } from "../src/template/note";
import { processGenres } from "../src/genres";
import { diffProps } from "../src/diff";
import { mergeSettings } from "../src/settings";
import { matchTests } from "./match";
import { sectionTests } from "./sections";
import { repairTests } from "./repair";

let passed = 0;
function t(name: string, fn: () => void) {
	try {
		fn();
		passed++;
	} catch (e) {
		console.error(`✗ ${name}`);
		throw e;
	}
}

const scope = {
	title: "Frieren: Beyond Journey's End",
	year: "2020",
	genres: ["Adventure", "Drama", "Fantasy"],
	chapters: 140,
	empty: [],
	nothing: null,
	authors: [{ name: "Kanehito Yamada" }, { name: "Tsukasa Abe" }],
	description: "Line one\nLine two",
};

t("plain variable", () => assert.equal(render("{{title}}", scope), "Frieren: Beyond Journey's End"));
t("array joins with comma", () => assert.equal(render("{{genres}}", scope), "Adventure, Drama, Fantasy"));
t("join filter", () => assert.equal(render('{{genres|join:" / "}}', scope), "Adventure / Drama / Fantasy"));
t("slice", () => assert.equal(render("{{year|slice:0,2}}", scope), "20"));
t("replace pairs", () => assert.equal(render('{{title|replace:":":"","\'":""}}', scope), "Frieren Beyond Journeys End"));
t("regex replace", () => assert.equal(render('{{title|replace:"/\\s+/g":"_"}}', scope), "Frieren:_Beyond_Journey's_End"));
t("index + path", () => assert.equal(render("{{authors[0].name}}", scope), "Kanehito Yamada"));
t("[*] map", () => assert.equal(render('{{authors[*].name|join:" & "}}', scope), "Kanehito Yamada & Tsukasa Abe"));
t("safe_name", () => assert.equal(render("{{title|safe_name}}", scope), "Frieren Beyond Journey's End"));
t("lone expression keeps type", () => assert.deepEqual(renderValue("{{genres}}", scope), scope.genres));
t("lone number", () => assert.equal(renderValue("{{chapters}}", scope), 140));
t("calc", () => assert.equal(renderValue('{{chapters|calc:"/2"}}', scope), 70));
t("if/else", () => assert.equal(render("{% if empty %}yes{% else %}no{% endif %}", scope), "no"));
t("elseif + contains", () =>
	assert.equal(render('{% if genres contains "Horror" %}h{% elseif genres contains "Drama" %}d{% endif %}', scope), "d"));
t("for loop", () => assert.equal(render("{% for g in genres %}[{{g}}]{% endfor %}", scope), "[Adventure][Drama][Fantasy]"));
t("block tags eat their line", () => assert.equal(render("a\n{% if year %}\nb\n{% endif %}\nc", scope), "a\nb\nc"));
t("list filter", () => assert.equal(render("{{genres|list}}", scope), "- Adventure\n- Drama\n- Fantasy"));
t("default", () => assert.equal(render('{{nothing|default:"?"}}', scope), "?"));
t("wikilink", () => assert.equal(render("{{genres|wikilink|join}}", scope), "[[Adventure]], [[Drama]], [[Fantasy]]"));

t("frontmatter types", () => {
	const tpl = `---
tags: [review, manga]
rating:
genre: {{genres}}
empty: {{empty}}
ChapterLength: {{chapters}}
publish_date: {{year}}
title: "{{title}}"
mixed:
  - fixed
  - {{genres}}
desc: {{description}}
---
# {{title}}
`;
	const out = renderNote(tpl, scope).text;
	assert.equal(
		out,
		`---
tags:
  - review
  - manga
rating:
genre:
  - Adventure
  - Drama
  - Fantasy
empty:
ChapterLength: 140
publish_date: "2020"
title: "Frieren: Beyond Journey's End"
mixed:
  - fixed
  - Adventure
  - Drama
  - Fantasy
desc: |-
  Line one
  Line two
---
# Frieren: Beyond Journey's End
`,
	);
});

t("default templates render", () => {
	for (const [type, tpl] of Object.entries(DEFAULT_TEMPLATES)) {
		const out = renderNote(tpl, { ...scope, mediaType: type, cover: "https://x/y.jpg", url: "https://x" }).text;
		assert.ok(out.startsWith("---\n"), type);
	}
});

t("tmdb genre split + rename + dedupe", () =>
	assert.deepEqual(
		processGenres(["Sci-Fi & Fantasy", "Action & Adventure", "Science Fiction", "Audiobook"], "tmdb", {
			splitTmdb: true,
			map: "Science Fiction: Sci-Fi\nAudiobook:",
		}),
		["Sci-Fi", "Fantasy", "Action", "Adventure"],
	));
t("no split for other providers", () => assert.deepEqual(processGenres(["Card & Board Game"], "igdb", { splitTmdb: true, map: "" }), ["Card & Board Game"]));

t("diff: fill/add ticked, change/merge not, fixed values ignored", () => {
	const props = renderProps(
		`tags: [review, manga]
mediaStatus: [waiting]
genre: {{genres}}
ChapterLength: {{chapters}}
PublicationStatus: {{status}}
seriesEndDate: {{end}}
cover: {{cover}}
source: {{url}}`,
		{ genres: ["Drama", "Romance"], chapters: 110, status: "Finished", end: "2023-06-12", cover: "https://new", url: "https://anilist.co/manga/1" },
	);
	const changes = diffProps(
		props,
		{ tags: ["review"], mediaStatus: ["completed"], genre: ["drama"], ChapterLength: null, PublicationStatus: "Releasing", cover: "https://old", source: "x" },
		{ skip: ["source"], onlyIfEmpty: ["cover"] },
	);
	const byKey = Object.fromEntries(changes.map((c) => [c.key, c]));
	assert.deepEqual(Object.keys(byKey).sort(), ["ChapterLength", "PublicationStatus", "genre", "seriesEndDate"]);
	assert.equal(byKey.ChapterLength.kind, "fill");
	assert.equal(byKey.ChapterLength.checked, true);
	assert.equal(byKey.seriesEndDate.kind, "add");
	assert.equal(byKey.PublicationStatus.kind, "change");
	assert.equal(byKey.PublicationStatus.checked, false);
	assert.deepEqual(byKey.genre.newValue, ["drama", "Romance"]);
	assert.equal(byKey.genre.checked, false);
});

t("status override replaces the template value or is appended", () => {
	const tpl = "---\nmediaStatus: [waiting]\nrating:\n---\n";
	assert.equal(renderNote(tpl, {}, { mediaStatus: ["current"] }).text, "---\nmediaStatus:\n  - current\nrating:\n---\n");
	assert.equal(renderNote("---\nrating:\n---\n", {}, { myStatus: ["on hold"] }).text, "---\nrating:\nmyStatus:\n  - on hold\n---\n");
});

t("tags merge is ticked (additions only)", () => {
	const props = renderProps(`tags: [review, manga, "{{originTag}}"]`, { originTag: "manhwa" });
	const [c] = diffProps(props, { tags: ["review", "manga", "garden/Sapling"] });
	assert.equal(c.kind, "merge");
	assert.equal(c.checked, true);
	assert.deepEqual(c.newValue, ["review", "manga", "garden/Sapling", "manhwa"]);
	assert.deepEqual(diffProps(renderProps(`tags: [review, manga, "{{originTag}}"]`, { originTag: "" }), { tags: ["review", "manga"] }), []);
});

t("settings upgrade adds IGDB renames once, keeps user lines", () => {
	const s = mergeSettings({ genreMap: "Science Fiction: Sci-Fi\nPlatform: Platform Game" } as any);
	assert.equal(s.genreMap, "Science Fiction: Sci-Fi\nPlatform: Platform Game\nRole-playing (RPG): RPG\nTurn-based strategy (TBS): Turn Based");
	assert.equal(mergeSettings(s).genreMap, s.genreMap);
});

matchTests(t);
sectionTests(t);
repairTests(t);

// The review step must not drop genres when the genre picker is off (games always open it for covers).
{
	const { ReviewModal } = await import("../src/ui/ReviewModal");
	const { prepareData } = await import("../src/creator");
	for (const [picker, expected] of [["off", ["Racing", "Arcade"]], ["all", ["Racing", "Arcade"]], ["none", []]] as const) {
		const settings = mergeSettings(null);
		settings.types.game.genrePicker = picker;
		const plugin = { settings, app: {} } as any;
		const data = prepareData(plugin, { mediaType: "game", provider: "igdb", genres: ["Racing", "Arcade"], cover: "" } as any);
		const modal = new ReviewModal(plugin, data, { coverPicker: true, genrePicker: picker });
		const choice = modal.choose();
		(modal as any).finish();
		assert.deepEqual((await choice)?.genres, expected, `genre picker ${picker}`);
	}
	passed++;
}

// Template folders: shared, per type, and moving edited templates when the folder changes.
{
	const { TFile, TFolder } = await import("obsidian");
	const { loadTemplate, rememberTemplates, templatePath } = await import("../src/creator");
	const files = new Map<string, any>();
	const add = (path: string, text: string) => files.set(path, Object.assign(new TFile(), { path, text }));
	const app = {
		vault: {
			getAbstractFileByPath: (p: string) => files.get(p) ?? null,
			createFolder: async (p: string) => void files.set(p, Object.assign(new TFolder(), { path: p })),
			create: async (p: string, text: string) => void add(p, text),
			read: async (f: any) => f.text,
		},
		fileManager: {
			renameFile: async (f: any, to: string) => {
				files.delete(f.path);
				f.path = to;
				files.set(to, f);
			},
		},
	};
	const settings = mergeSettings({ templateFolder: "Old", types: { game: { folder: "Games" } } } as any);
	const plugin = { settings, app } as any;
	assert.equal(templatePath(plugin, "game"), "Old/game.md");
	add("Old/game.md", "my game");
	add("Old/book.md", "my book");

	rememberTemplates(plugin);
	settings.templateFolder = "10 - t"; // half-typed: settings save on every keystroke
	rememberTemplates(plugin);
	settings.templateFolder = "10 - templates";
	rememberTemplates(plugin);
	settings.types.game.templateFolder = "Game templates";
	assert.equal(await loadTemplate(plugin, "game"), "my game");
	assert.equal(await loadTemplate(plugin, "book"), "my book");
	assert.ok(files.has("Game templates/game.md") && files.has("10 - templates/book.md"));
	assert.ok(!files.has("Old/game.md") && !files.has("Old/book.md"));
	assert.equal(await loadTemplate(plugin, "tv"), DEFAULT_TEMPLATES.tv);

	// A template already in the new folder wins and the old one stays put.
	add("Other/book.md", "other book");
	rememberTemplates(plugin);
	settings.templateFolder = "Other";
	assert.equal(await loadTemplate(plugin, "book"), "other book");
	assert.ok(files.has("10 - templates/book.md"));
	assert.deepEqual(mergeSettings(null).previousTemplates, {});
	passed++;
}

// Goodreads pacer: retries after a block, then gives up on the rest.
{
	const { GoodreadsPacer, GoodreadsSkipped } = await import("../src/pacing");
	const { GoodreadsBlocked } = await import("../src/providers/goodreads");
	const notices: (string | null)[] = [];
	const p = new GoodreadsPacer({ cancelled: () => false, notice: (m) => notices.push(m), pageGap: 1, pageJitter: 1, searchGap: 1, cooldowns: [5, 5] });
	let calls = 0;
	const v = await p.run("page", async () => {
		if (++calls < 2) throw new GoodreadsBlocked();
		return "ok";
	});
	assert.equal(v, "ok");
	assert.equal(calls, 2);
	assert.ok(String(notices[0]).includes("Pausing"));
	assert.equal(notices[1], null);
	await assert.rejects(() => p.run("search", async () => { throw new GoodreadsBlocked(); }), GoodreadsSkipped);
	assert.equal(p.gaveUp, true);
	await assert.rejects(() => p.run("page", async () => "never"), GoodreadsSkipped);
	await assert.rejects(() => p.run("page", async () => { throw new Error("other"); }), GoodreadsSkipped);
	const q = new GoodreadsPacer({ cancelled: () => false, pageGap: 1, cooldowns: [5] });
	await assert.rejects(() => q.run("page", async () => { throw new Error("404"); }), /404/);
	passed++;
}

console.log(`✓ ${passed} unit tests passed`);
