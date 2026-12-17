/**
 * Filling empty sections of a note's body (e.g. "## Synopsis:") from its template.
 * Only sections whose template content uses a {{variable}} are considered, and only
 * when the note's section is empty — a section holding nothing but links counts as empty.
 */
import { render, Scope } from "./template/engine";
import { splitFrontmatter } from "./template/note";

export interface Section {
	heading: string;
	level: number;
	/** Offsets into the text: the heading line, and the section's content after it. */
	headingStart: number;
	contentStart: number;
	end: number;
}

export interface SectionFill {
	heading: string;
	content: string;
	/** Set when the note's section has different text: replace it (offered unticked). */
	replace?: { old: string };
	/** Set when the note doesn't have this heading yet: add it as a new section. */
	insert?: {
		level: number;
		/** Headings that come after this one in the template; the new section goes before the first the note has. */
		before: string[];
		/** It's the template's first section after the title: put it at the top of the note instead. */
		first?: boolean;
	};
}

export function findSections(text: string): Section[] {
	const sections: Section[] = [];
	const re = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm;
	let inFence = false;
	const fences: [number, number][] = [];
	// Ignore "#" lines inside code blocks.
	const fenceRe = /^(```|~~~)/gm;
	let fm: RegExpExecArray | null;
	let open = -1;
	while ((fm = fenceRe.exec(text))) {
		if (open < 0) open = fm.index;
		else {
			fences.push([open, fm.index]);
			open = -1;
		}
	}
	if (open >= 0) fences.push([open, text.length]);
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) {
		inFence = fences.some(([a, b]) => m!.index > a && m!.index < b);
		if (inFence) continue;
		sections.push({ heading: m[2], level: m[1].length, headingStart: m.index, contentStart: m.index + m[0].length, end: text.length });
	}
	for (let i = 0; i < sections.length; i++) {
		const next = sections.slice(i + 1).find((s) => s.level <= sections[i].level);
		sections[i].end = next ? next.headingStart : text.length;
	}
	return sections;
}

export const normHeading = (h: string) => h.replace(/[:：\s]+$/, "").trim().toLowerCase();

/** Empty, or nothing but whitespace and bare links. */
export function isEmptySection(content: string): boolean {
	return (
		content
			.replace(/<https?:\/\/[^>]+>/g, "")
			.replace(/\[[^\]]*\]\(https?:\/\/[^)]+\)/g, "")
			.replace(/https?:\/\/\S+/g, "")
			.trim() === ""
	);
}

/** For comparing section text: ignore links, Markdown symbols, case and spacing. */
export function normText(s: string): string {
	return s
		.replace(/https?:\/\/\S+/g, "")
		.replace(/[*_`>#[\]()~]/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.toLowerCase();
}

/** The part of a section that a fill/replace may touch: its text up to the first sub-heading. */
function ownText(body: string, s: Section, all: Section[]): { start: number; end: number } {
	const sub = all.find((x) => x.headingStart > s.headingStart && x.headingStart < s.end);
	return { start: s.contentStart, end: sub ? sub.headingStart : s.end };
}

/**
 * Sections to fill: template sections with variables whose counterpart in the note is empty,
 * or missing altogether (then `insert` says where to add it). The top-level title section is never added.
 */
export function sectionFills(noteText: string, template: string, scope: Scope): SectionFill[] {
	const tplBody = splitFrontmatter(template).body;
	const allTpl = findSections(tplBody);
	const tplSections = allTpl.filter((s) => s.level > 1 && tplBody.slice(s.contentStart, s.end).includes("{{"));
	if (!tplSections.length) return [];
	const noteBody = splitFrontmatter(noteText).body;
	const noteSections = findSections(noteBody);
	const fills: SectionFill[] = [];
	for (const t of tplSections) {
		// Render just this section's template content (nested headings inside it come along).
		const content = render(tplBody.slice(t.contentStart, t.end), scope).trim();
		if (isEmptySection(content)) continue;
		const n = noteSections.find((s) => normHeading(s.heading) === normHeading(t.heading));
		if (n) {
			if (isEmptySection(noteBody.slice(n.contentStart, n.end))) {
				fills.push({ heading: n.heading, content });
				continue;
			}
			// Has text: offer a replacement only if it differs (text that already contains the source's counts as the same).
			const own = ownText(noteBody, n, noteSections);
			const old = noteBody.slice(own.start, own.end).trim();
			const a = normText(old);
			const b = normText(content);
			if (a && b && a !== b && !a.includes(b)) fills.push({ heading: n.heading, content, replace: { old } });
			continue;
		}
		const before = allTpl.filter((x) => x.headingStart > t.headingStart && x.level <= t.level).map((x) => x.heading);
		const first = !allTpl.some((x) => x.headingStart < t.headingStart && x.level > 1 && x.level <= t.level);
		fills.push({ heading: t.heading, content, insert: { level: t.level, before, ...(first ? { first: true } : {}) } });
	}
	return fills;
}

/** Writes a fill into the note: into the section if it's still empty, or as a new section if it's missing. */
export function applySectionFill(noteText: string, fill: SectionFill): string {
	const { fm, body } = splitFrontmatter(noteText);
	const prefixLen = noteText.length - body.length;
	const prefix = fm === null ? "" : noteText.slice(0, prefixLen);
	const sections = findSections(body);
	const s = sections.find((x) => normHeading(x.heading) === normHeading(fill.heading));
	if (!s) {
		if (!fill.insert) return noteText;
		const block = `${"#".repeat(fill.insert.level)} ${fill.heading}\n\n${fill.content.trim()}\n\n`;
		// A later section goes before the first heading that follows it in the template...
		if (!fill.insert.first) {
			const wanted = new Set(fill.insert.before.map(normHeading));
			const next = sections.find((x) => wanted.has(normHeading(x.heading)) && x.level <= fill.insert!.level);
			if (next) return prefix + body.slice(0, next.headingStart) + block + body.slice(next.headingStart);
		}
		// ...the first one (and any without an anchor) just under a top "# Title" line...
		const h1 = sections.find((x) => x.level === 1);
		if (h1 && h1 === sections[0]) {
			const lineEnd = body.indexOf("\n", h1.headingStart);
			const at = lineEnd < 0 ? body.length : lineEnd + 1;
			const rest = body.slice(at).replace(/^\n+/, "");
			return prefix + body.slice(0, at) + "\n" + block + rest;
		}
		// ...else at the top of the note.
		return prefix + block + body.replace(/^\n+/, "");
	}
	if (fill.replace) {
		// Only if the text is still what was shown when the change was offered.
		const own = ownText(body, s, sections);
		if (normText(body.slice(own.start, own.end)) !== normText(fill.replace.old)) return noteText;
		return prefix + body.slice(0, own.start) + "\n\n" + fill.content.trim() + "\n\n" + body.slice(own.end).replace(/^\n+/, "");
	}
	if (!isEmptySection(body.slice(s.contentStart, s.end))) return noteText;
	const after = body.slice(s.end);
	const newBody = body.slice(0, s.contentStart) + "\n\n" + fill.content.replace(/^\s+/, "") + "\n\n" + after.replace(/^\n+/, "");
	return prefix + newBody;
}
