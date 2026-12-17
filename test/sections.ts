import assert from "node:assert/strict";
import { applySectionFill, findSections, isEmptySection, sectionFills } from "../src/sections";

export function sectionTests(t: (name: string, fn: () => void) => void) {
	const template = `---
tags: [review]
---
# {{title}}

## Synopsis:

{{description}}

{{url}}

## Thoughts

`;
	const scope = { title: "Blue Box", description: "Taiki loves Chinatsu.", url: "https://anilist.co/manga/1" };
	const emptyNote = `---
tags: [review]
---
# Blue Box

## Synopsis:

https://anilist.co/manga/132182/Blue-Box/

## Thoughts

My thoughts here.
`;
	t("sections: found, code fences ignored", () => {
		const s = findSections("# A\ntext\n```\n# not a heading\n```\n## B\nx\n");
		assert.deepEqual(s.map((x) => x.heading), ["A", "B"]);
	});
	t("sections: links-only counts as empty", () => {
		assert.ok(isEmptySection("\n\nhttps://x.y/z\n\n"));
		assert.ok(!isEmptySection("\nSome text\n"));
	});
	t("sections: empty synopsis gets filled, thoughts untouched", () => {
		const fills = sectionFills(emptyNote, template, scope);
		assert.deepEqual(fills, [{ heading: "Synopsis:", content: "Taiki loves Chinatsu.\n\nhttps://anilist.co/manga/1" }]);
		const out = applySectionFill(emptyNote, fills[0]);
		assert.ok(out.includes("## Synopsis:\n\nTaiki loves Chinatsu.\n\nhttps://anilist.co/manga/1\n\n## Thoughts\n\nMy thoughts here."), out);
		assert.ok(out.startsWith("---\ntags: [review]\n---\n# Blue Box"));
	});
	t("sections: filled synopsis left alone; heading match ignores colon", () => {
		const note = emptyNote.replace("## Synopsis:\n\nhttps", "## Synopsis\n\nAlready written.\n\nhttps");
		// Not filled; only offered as a replacement (which the update leaves unticked).
		assert.ok(sectionFills(note, template, scope).every((f) => f.replace));
		const noColon = emptyNote.replace("## Synopsis:", "## Synopsis");
		assert.equal(sectionFills(noColon, template, scope)[0].heading, "Synopsis");
	});
	t("sections: a later template section goes before the next template heading", () => {
		const tpl2 = "# {{title}}\n\n## Synopsis\n\nstatic\n\n## Info\n\n{{description}}\n\n## Thoughts\n";
		const note = "# X\n\n## Synopsis\n\nmine\n\n## Log\n\nlots\n\n## Thoughts\n\nt\n";
		const f = sectionFills(note, tpl2, scope)[0];
		assert.equal(f.insert?.first, undefined);
		assert.equal(applySectionFill(note, f), "# X\n\n## Synopsis\n\nmine\n\n## Log\n\nlots\n\n## Info\n\nTaiki loves Chinatsu.\n\n## Thoughts\n\nt\n");
	});
	t("sections: missing first section → at the top, under the title", () => {
		const note = "---\ntags: [review]\n---\n# Chrono Trigger \n\n## thoughts \n\nlong notes\n";
		const fills = sectionFills(note, template, scope);
		assert.equal(fills.length, 1);
		assert.deepEqual(fills[0].insert, { level: 2, before: ["Thoughts"], first: true });
		const out = applySectionFill(note, fills[0]);
		assert.equal(out, "---\ntags: [review]\n---\n# Chrono Trigger \n\n## Synopsis:\n\nTaiki loves Chinatsu.\n\nhttps://anilist.co/manga/1\n\n## thoughts \n\nlong notes\n");
	});
	t("sections: missing first section, anchor far down → still under the # title; no title → top", () => {
		const engage = "# Engage\n\n## First Playthrough\n\nx\n\n## Thoughts\n\ny\n";
		const fill = sectionFills(engage, template, scope)[0];
		assert.equal(applySectionFill(engage, fill), "# Engage\n\n## Synopsis:\n\nTaiki loves Chinatsu.\n\nhttps://anilist.co/manga/1\n\n## First Playthrough\n\nx\n\n## Thoughts\n\ny\n");
		const top = "---\na: 1\n---\n\n\nFirst playthrough:\n- done\n";
		assert.equal(applySectionFill(top, sectionFills(top, template, scope)[0]), "---\na: 1\n---\n## Synopsis:\n\nTaiki loves Chinatsu.\n\nhttps://anilist.co/manga/1\n\nFirst playthrough:\n- done\n");
	});
	t("sections: different synopsis → replace offered; containing the source text → same", () => {
		const note = "# B\n\n## Synopsis:\n\nOld clipper text.\n\nhttps://x\n\n### my sub notes\n\nkeep me\n\n## Thoughts\n";
		const f = sectionFills(note, template, scope)[0];
		assert.deepEqual(f.replace, { old: "Old clipper text.\n\nhttps://x" });
		const out = applySectionFill(note, f);
		assert.equal(out, "# B\n\n## Synopsis:\n\nTaiki loves Chinatsu.\n\nhttps://anilist.co/manga/1\n\n### my sub notes\n\nkeep me\n\n## Thoughts\n");
		// Edited since the scan → left alone.
		assert.equal(applySectionFill(note.replace("Old clipper", "Edited"), f), note.replace("Old clipper", "Edited"));
		const same = "# B\n\n## Synopsis:\n\n*Taiki* loves Chinatsu. My own extra line.\n\n## Thoughts\n";
		assert.deepEqual(sectionFills(same, template, scope), []);
	});
	t("sections: title section (# {{title}}) is never added", () => {
		assert.ok(sectionFills("## Synopsis:\n\nwritten\n", template, scope).every((f) => f.heading !== "{{title}}"));
	});
}
