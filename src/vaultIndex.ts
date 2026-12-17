import { TFile } from "obsidian";
import type MediaClipperPlugin from "./main";
import { inferType, nameHints, normTitle, parseTagMap } from "./match";
import { SearchResult } from "./types";

/** Keys that identify an entry on its site, e.g. "tmdb:movie:693134", "igdb:slug:hades-ii". */
export function resultKeys(r: SearchResult): string[] {
	const keys: string[] = [];
	if (r.provider === "tmdb") keys.push(`tmdb:${r.mediaType}:${r.id}`);
	else keys.push(`${r.provider}:${r.id}`);
	if (r.provider === "igdb") {
		const slug = r.url?.match(/igdb\.com\/games\/([a-z0-9-]+)/i)?.[1];
		if (slug) keys.push(`igdb:slug:${slug.toLowerCase()}`);
	}
	return keys;
}

export interface ExistingNote {
	file: TFile;
	/** "link": the note's source points at this exact entry. "name": same type and name, but no matching link. */
	how: "link" | "name";
}

/** Notes already in the vault, by source link and by type + name. Built on demand (fast, from the metadata cache). */
export class VaultIndex {
	private byKey = new Map<string, TFile>();
	private byName = new Map<string, TFile>();

	constructor(private plugin: MediaClipperPlugin) {
		const tagMap = parseTagMap(plugin.settings.tagTypeMap);
		const sourceKey = plugin.settings.sourceProperty;
		for (const file of plugin.app.vault.getMarkdownFiles()) {
			const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter;
			if (!fm) continue;
			const src = fm[sourceKey];
			if (typeof src === "string" && src.trim()) {
				for (const p of Object.values(plugin.providers)) {
					const r = p.fromUrl?.(src.trim());
					if (r) {
						for (const k of resultKeys(r)) this.byKey.set(k, file);
						break;
					}
				}
			}
			const type = inferType(fm, tagMap);
			if (type) {
				const name = normTitle(nameHints(file.basename, type, fm).query);
				if (name) this.byName.set(`${type}:${name}`, file);
			}
		}
	}

	find(r: SearchResult): ExistingNote | null {
		for (const k of resultKeys(r)) {
			const f = this.byKey.get(k);
			if (f) return { file: f, how: "link" };
		}
		const names = [r.title, ...(r.altTitles ?? [])].map((t) => `${r.mediaType}:${normTitle(t)}`);
		for (const n of names) {
			const f = this.byName.get(n);
			if (f) return { file: f, how: "name" };
		}
		return null;
	}
}
