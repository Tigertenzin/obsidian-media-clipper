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
		assert.deepEqual(sectionFills(note, template, scope), []);
		const noColon = emptyNote.replace("## Synopsis:", "## Synopsis");
		assert.equal(sectionFills(noColon, template, scope)[0].heading, "Synopsis");
	});
	t("sections: note without the heading isn't changed", () => {
		assert.deepEqual(sectionFills("# X\n\n## Thoughts\n", template, scope), []);
	});
}
