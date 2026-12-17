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

/** Sections to fill: template sections with variables whose counterpart in the note is empty. */
export function sectionFills(noteText: string, template: string, scope: Scope): SectionFill[] {
	const tplBody = splitFrontmatter(template).body;
	const tplSections = findSections(tplBody).filter((s) => tplBody.slice(s.contentStart, s.end).includes("{{"));
	if (!tplSections.length) return [];
	const noteBody = splitFrontmatter(noteText).body;
	const noteSections = findSections(noteBody);
	const fills: SectionFill[] = [];
	for (const t of tplSections) {
		const n = noteSections.find((s) => normHeading(s.heading) === normHeading(t.heading));
		if (!n || !isEmptySection(noteBody.slice(n.contentStart, n.end))) continue;
		// Render just this section's template content (nested headings inside it come along).
		const content = render(tplBody.slice(t.contentStart, t.end), scope).trim();
		if (isEmptySection(content)) continue;
		fills.push({ heading: n.heading, content });
	}
	return fills;
}

/** Writes a fill into the note, if that section is still empty. */
export function applySectionFill(noteText: string, fill: SectionFill): string {
	const { fm, body } = splitFrontmatter(noteText);
	const prefixLen = noteText.length - body.length;
	const s = findSections(body).find((x) => normHeading(x.heading) === normHeading(fill.heading));
	if (!s || !isEmptySection(body.slice(s.contentStart, s.end))) return noteText;
	const after = body.slice(s.end);
	const newBody = body.slice(0, s.contentStart) + "\n\n" + fill.content.replace(/^\s+/, "") + "\n\n" + after.replace(/^\n+/, "");
	return (fm === null ? "" : noteText.slice(0, prefixLen)) + newBody;
}
