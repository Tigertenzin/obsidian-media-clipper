import assert from "node:assert/strict";
import { repairTemplate } from "../src/template/repair";
import { renderNote } from "../src/template/note";
import { DEFAULT_TEMPLATES } from "../src/template/defaults";

export function repairTests(t: (name: string, fn: () => void) => void) {
	const broken = `---
tags:
  - review
  - manga
rating:
cover:
  "{ cover }":
genre:
  "{ genres }":
ChapterLength:
  "{ chapters }":
---
# {{title}}

{{description}}
`;
	t("repair: Obsidian's rewritten lines become quoted variables again", () => {
		const r = repairTemplate(broken);
		assert.ok(r.repaired);
		assert.equal(
			r.text,
			`---\ntags:\n  - review\n  - manga\nrating:\ncover: "{{cover}}"\ngenre: "{{genres}}"\nChapterLength: "{{chapters}}"\n---\n# {{title}}\n\n{{description}}\n`,
		);
		const out = renderNote(r.text, { cover: "https://c", genres: ["A", "B"], chapters: 110, title: "T", description: "D" }).text;
		assert.ok(out.includes('cover: https://c\ngenre:\n  - A\n  - B\nChapterLength: 110\n'), out);
	});
	t("repair: unquoted values and flow-list items get quoted; body untouched", () => {
		const r = repairTemplate(`---\ndeveloper: {{developers|join:", "}}\ntags: [review, anime, {% if format == "Movie" %}movie{% else %}tvseries{% endif %}]\ncover: {{cover}}\nlist:\n  - {{genres}}\nok: "{{x}}"\n---\n{{body}}\n`);
		assert.equal(
			r.text,
			`---\ndeveloper: '{{developers|join:", "}}'\ntags: [review, anime, '{% if format == "Movie" %}movie{% else %}tvseries{% endif %}']\ncover: "{{cover}}"\nlist:\n  - "{{genres}}"\nok: "{{x}}"\n---\n{{body}}\n`,
		);
		const out = renderNote(r.text, { developers: ["A", "B"], format: "Movie", cover: "c", genres: ["G"], x: "y", body: "b" }).text;
		assert.ok(out.includes("developer: A, B\ntags:\n  - review\n  - anime\n  - movie\ncover: c\nlist:\n  - G\nok: y\n"), out);
	});
	t("repair: default templates are already safe", () => {
		for (const [k, v] of Object.entries(DEFAULT_TEMPLATES)) assert.equal(repairTemplate(v).repaired, false, k);
	});
}
