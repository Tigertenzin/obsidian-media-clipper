import { Notice, TFile } from "obsidian";
import type MediaClipperPlugin from "./main";
import { buildScope, loadTemplate, prepareData } from "./creator";
import { diffProps, PropChange } from "./diff";
import { renderProps, splitFrontmatter } from "./template/note";
import { MediaData, MediaType, SearchResult } from "./types";
import { UpdateModal } from "./ui/UpdateModal";
import { SearchModal } from "./ui/SearchModal";
import { errMsg } from "./util";

/** Finds which provider a source URL belongs to. */
export function resultFromUrl(plugin: MediaClipperPlugin, url: string): SearchResult | null {
	for (const p of Object.values(plugin.providers)) {
		const r = p.fromUrl?.(url);
		if (r) return r;
	}
	return null;
}

/** Command: refresh the current note's metadata from its source URL (or by searching if it has none). */
export async function updateActiveNote(plugin: MediaClipperPlugin): Promise<void> {
	const file = plugin.app.workspace.getActiveFile();
	if (!file || file.extension !== "md") {
		new Notice("Media Clipper: open a note first.");
		return;
	}
	const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
	const source = fm[plugin.settings.sourceProperty];
	const result = typeof source === "string" ? resultFromUrl(plugin, source.trim()) : null;
	if (result) {
		await updateFromResult(plugin, file, result);
		return;
	}
	new Notice(
		source
			? `Media Clipper: "${plugin.settings.sourceProperty}" isn't a TMDB, AniList, IGDB or Goodreads link — search for it instead.`
			: `Media Clipper: no "${plugin.settings.sourceProperty}" link in this note — search for it instead.`,
	);
	new SearchModal(plugin, plugin.settings.lastFilter, (r) => void updateFromResult(plugin, file, r), {
		initialQuery: file.basename.replace(/\s*\(\d{4}\)\s*$/, "").replace(/\s+by\s+.+$/, ""),
		title: `Find "${file.basename}"`,
	}).open();
}

/** Games: look up a SteamGridDB cover, but only when the note has none. */
export async function addGameCover(plugin: MediaClipperPlugin, data: MediaData, fm: Record<string, unknown>): Promise<void> {
	if (data.mediaType !== "game" || fm.cover || !plugin.sgdb.ready()) return;
	try {
		const g = await plugin.sgdb.match(data.title, (data.steamAppId as string) || undefined);
		const grids = g ? await plugin.sgdb.grids(g.id) : [];
		if (grids[0]) data.cover = grids[0].url;
	} catch (e) {
		console.warn("[media-clipper] SteamGridDB lookup failed", e);
	}
}

/** Template frontmatter for a type (read once per bulk run when a cache is passed). */
export async function templateFrontmatter(plugin: MediaClipperPlugin, type: MediaType, cache?: Map<MediaType, string>): Promise<string> {
	const hit = cache?.get(type);
	if (hit !== undefined) return hit;
	const fm = splitFrontmatter(await loadTemplate(plugin, type)).fm ?? "";
	cache?.set(type, fm);
	return fm;
}

/** Differences between an item's fresh metadata and a note's frontmatter. `data` must already be prepared. */
export function changesFor(plugin: MediaClipperPlugin, fm: Record<string, unknown>, data: MediaData, templateFm: string): PropChange[] {
	data.coverUrl = data.cover;
	const rendered = renderProps(templateFm, buildScope(data));
	const sourceKey = plugin.settings.sourceProperty;
	const changes = diffProps(rendered, fm, { skip: [sourceKey], onlyIfEmpty: ["cover"] });
	// A note found by searching gets its source link too.
	if (!fm[sourceKey]) changes.unshift({ key: sourceKey, kind: "add", oldValue: undefined, newValue: data.url, checked: true });
	return changes;
}

/** Fetches the item, renders the type's template, and offers the differences. */
export async function computeChanges(
	plugin: MediaClipperPlugin,
	file: TFile,
	result: SearchResult,
): Promise<{ data: MediaData; changes: PropChange[] }> {
	const raw = await plugin.providers[result.provider].details(result);
	const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
	const data = prepareData(plugin, raw);
	await addGameCover(plugin, data, fm);
	const changes = changesFor(plugin, fm, data, await templateFrontmatter(plugin, data.mediaType));
	return { data, changes };
}

export async function updateFromResult(plugin: MediaClipperPlugin, file: TFile, result: SearchResult): Promise<void> {
	const notice = new Notice(`Fetching ${result.title === "TMDB link" || result.title.endsWith(" link") ? "metadata" : result.title}…`, 0);
	let data: MediaData;
	let changes: PropChange[];
	try {
		({ data, changes } = await computeChanges(plugin, file, result));
	} catch (e) {
		notice.hide();
		console.error("[media-clipper]", e);
		new Notice(`Media Clipper: couldn't load metadata. ${errMsg(e)}`);
		return;
	}
	notice.hide();
	if (!changes.length) {
		new Notice(`"${file.basename}" is already up to date.`);
		return;
	}
	const picked = await new UpdateModal(plugin, file, data, changes).choose();
	if (!picked?.length) return;
	await applyChanges(plugin, file, picked);
	new Notice(`Updated ${picked.length} propert${picked.length === 1 ? "y" : "ies"} in "${file.basename}".`);
}

export async function applyChanges(plugin: MediaClipperPlugin, file: TFile, changes: PropChange[]): Promise<void> {
	await plugin.app.fileManager.processFrontMatter(file, (fm) => {
		for (const c of changes) fm[c.key] = c.newValue;
	});
}
