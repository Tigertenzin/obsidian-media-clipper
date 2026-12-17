import assert from "node:assert/strict";
import { render, renderValue } from "../src/template/engine";
import { renderNote } from "../src/template/note";
import { DEFAULT_TEMPLATES } from "../src/template/defaults";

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

console.log(`✓ ${passed} unit tests passed`);
