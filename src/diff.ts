import { RenderedProp } from "./template/note";

export type ChangeKind = "add" | "fill" | "merge" | "change";

export interface PropChange {
	key: string;
	kind: ChangeKind;
	oldValue: unknown;
	newValue: unknown;
	/** Ticked by default: adding/filling empty properties yes, overwriting your values no. */
	checked: boolean;
	/** Set for a body section fill (e.g. "Synopsis:") instead of a frontmatter property. */
	section?: string;
	/** For a section the note doesn't have yet: where to add it. */
	sectionInsert?: { level: number; before: string[]; first?: boolean };
	/** For replacing a section's existing text: what it said when the change was offered. */
	sectionReplace?: { old: string };
}

export interface DiffOptions {
	/** Never touched (e.g. the source URL itself). */
	skip?: string[];
	/** Only offered when the note's value is empty (e.g. cover). */
	onlyIfEmpty?: string[];
}

const isEmpty = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.filter((x) => x != null && x !== "").length === 0);

export function asList(v: unknown): string[] {
	if (v == null || v === "") return [];
	if (Array.isArray(v)) return v.filter((x) => x != null && x !== "").map((x) => String(x).trim());
	return String(v)
		.split(",")
		.map((x) => x.trim())
		.filter(Boolean);
}

const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();

/**
 * Compares freshly rendered template properties with a note's current frontmatter.
 * Only template properties that use a {{variable}} count as metadata; fixed defaults
 * like `mediaStatus: [waiting]` or `tags: [review]` are never proposed.
 */
export function diffProps(rendered: RenderedProp[], existing: Record<string, unknown>, opts: DiffOptions = {}): PropChange[] {
	const changes: PropChange[] = [];
	for (const p of rendered) {
		if (!p.key || p.raw !== undefined || !p.isMetadata) continue;
		if (opts.skip?.includes(p.key)) continue;
		if (isEmpty(p.value)) continue;
		const has = Object.prototype.hasOwnProperty.call(existing, p.key);
		const old = existing[p.key];

		if (!has || isEmpty(old)) {
			changes.push({ key: p.key, kind: has ? "fill" : "add", oldValue: old, newValue: p.value, checked: true });
			continue;
		}
		if (opts.onlyIfEmpty?.includes(p.key)) continue;

		if (p.isList) {
			const oldItems = asList(old);
			const have = new Set(oldItems.map(norm));
			const missing = (p.value as unknown[]).filter((x) => !have.has(norm(x)));
			// Adding tags (e.g. "manhwa") never removes anything you set, so those start ticked.
			if (missing.length) changes.push({ key: p.key, kind: "merge", oldValue: oldItems, newValue: [...oldItems, ...missing], checked: p.key === "tags" });
			continue;
		}
		const same = Array.isArray(old) ? norm(asList(old).join(", ")) === norm(p.value) : norm(old) === norm(p.value);
		if (!same) changes.push({ key: p.key, kind: "change", oldValue: old, newValue: p.value, checked: false });
	}
	return changes;
}
