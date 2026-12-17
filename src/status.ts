import type MediaClipperPlugin from "./main";

/**
 * Status values to offer: the ones already used in the vault's status property
 * (most used first), then the extra values from settings, then each type's default.
 */
export function knownStatuses(plugin: MediaClipperPlugin): string[] {
	const prop = plugin.settings.statusProperty;
	const counts = new Map<string, number>();
	for (const f of plugin.app.vault.getMarkdownFiles()) {
		const v = plugin.app.metadataCache.getFileCache(f)?.frontmatter?.[prop];
		for (const x of Array.isArray(v) ? v : v == null ? [] : [v]) {
			const s = String(x).trim();
			if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
		}
	}
	const out = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
	const extra = plugin.settings.statusExtra.split(",").map((s) => s.trim()).filter(Boolean);
	const defaults = Object.values(plugin.settings.types).map((t) => t.defaultStatus).filter(Boolean);
	for (const s of [...extra, ...defaults]) if (!out.includes(s)) out.push(s);
	return out;
}
