import { Notice, TFile } from "obsidian";
import type MediaClipperPlugin from "./main";
import { buildScope, loadTemplate, prepareData } from "./creator";
import { diffProps, PropChange } from "./diff";
import { renderProps, splitFrontmatter } from "./template/note";
import { MediaData, MediaType, SearchResult } from "./types";
import { inferType, knownLink, nameHints, parseTagMap } from "./match";
import { applySectionFill, sectionFills } from "./sections";
import type { IgdbProvider } from "./providers/igdb";
import { UpdateModal } from "./ui/UpdateModal";
import { SearchModal } from "./ui/SearchModal";
import { errMsg } from "./util";

/** Finds which provider a source URL belongs to. */
export function resultFromUrl(plugin: MediaClipperPlugin, url: string): SearchResult | null {
	for (const p of Object.values(plugin.providers)) {
		// Open Library is only a stand-in: notes linking there get matched to Goodreads.
		if (p.id === "openlibrary") continue;
		const r = p.fromUrl?.(url);
		if (r) return r;
	}
	return null;
}

/** Command: refresh the current note's metadata from its source link, or match it by searching. */
export async function updateActiveNote(plugin: MediaClipperPlugin): Promise<void> {
	const file = plugin.app.workspace.getActiveFile();
	if (!file || file.extension !== "md") {
		new Notice("Media Clipper: open a note first.");
		return;
	}
	const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
	const source = fm[plugin.settings.sourceProperty];
	const url = typeof source === "string" ? source.trim() : "";
	const result = url ? resultFromUrl(plugin, url) : null;
	if (result) {
		await updateFromResult(plugin, file, result, { replaceSource: false });
		return;
	}
	// Steam store / RAWG links can be matched to IGDB exactly.
	const link = url ? knownLink(url) : null;
	if (link && !plugin.providers.igdb.notReady()) {
		try {
			const igdb = plugin.providers.igdb as IgdbProvider;
			const id = link.kind === "steam" ? (await igdb.gameIdsBySteamAppIds([link.appId])).get(link.appId) : `slug:${link.slug}`;
			if (id) {
				const ok = await updateFromResult(plugin, file, { provider: "igdb", mediaType: "game", id, title: file.basename }, { replaceSource: true, quiet: true });
				if (ok) return;
			}
		} catch (e) {
			console.warn("[media-clipper] Steam/RAWG lookup failed", e);
		}
	}
	searchForNote(plugin, file);
}

/** Opens the search box for a note (type from its tags, name from its file name); the pick updates the note. */
export function searchForNote(plugin: MediaClipperPlugin, file: TFile): void {
	const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
	const type = inferType(fm, parseTagMap(plugin.settings.tagTypeMap));
	// (skip-tags only apply to bulk matching; a single note can always be searched)
	const hints = nameHints(file.basename, type ?? "movie", fm);
	const filter = type && plugin.settings.types[type].enabled ? type : plugin.settings.lastFilter;
	new SearchModal(plugin, filter, (r) => void updateFromResult(plugin, file, r, { replaceSource: true }), {
		initialQuery: hints.query,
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

/** The template for a type (read once per bulk run when a cache is passed). */
export async function templateText(plugin: MediaClipperPlugin, type: MediaType, cache?: Map<MediaType, string>): Promise<string> {
	const hit = cache?.get(type);
	if (hit !== undefined) return hit;
	const text = await loadTemplate(plugin, type);
	cache?.set(type, text);
	return text;
}

/** Differences between an item's fresh metadata and a note. `data` must already be prepared. */
export function changesFor(
	plugin: MediaClipperPlugin,
	fm: Record<string, unknown>,
	data: MediaData,
	template: string,
	opts: { replaceSource?: boolean; noteText?: string } = {},
): PropChange[] {
	return compareNote(plugin, fm, data, template, opts).changes;
}

export interface Unchanged {
	key: string;
	value: unknown;
}

/** Changes plus the metadata properties that already match. */
export function compareNote(
	plugin: MediaClipperPlugin,
	fm: Record<string, unknown>,
	data: MediaData,
	template: string,
	opts: { replaceSource?: boolean; noteText?: string } = {},
): { changes: PropChange[]; unchanged: Unchanged[] } {
	data.coverUrl = data.cover;
	const scope = buildScope(data);
	const rendered = renderProps(splitFrontmatter(template).fm ?? "", scope);
	const sourceKey = plugin.settings.sourceProperty;
	const changes = diffProps(rendered, fm, { skip: [sourceKey], onlyIfEmpty: ["cover"] });
	const src = typeof fm[sourceKey] === "string" ? (fm[sourceKey] as string).trim() : fm[sourceKey];
	// A note matched by searching gets the new link; an old link to another site is replaced.
	if (!src) changes.unshift({ key: sourceKey, kind: "add", oldValue: undefined, newValue: data.url, checked: true });
	else if (opts.replaceSource && src !== data.url) changes.unshift({ key: sourceKey, kind: "change", oldValue: src, newValue: data.url, checked: true });

	const changed = new Set(changes.map((c) => c.key));
	const unchanged = rendered
		.filter((p) => p.isMetadata && p.key && p.key !== sourceKey && !changed.has(p.key) && !(p.value == null || p.value === "" || (Array.isArray(p.value) && !p.value.length)))
		.map((p) => ({ key: p.key, value: fm[p.key] ?? p.value }));
	if (src && !changed.has(sourceKey)) unchanged.unshift({ key: sourceKey, value: src });

	// Empty body sections (e.g. "## Synopsis:") that the template fills from a variable.
	if (opts.noteText !== undefined) {
		for (const f of sectionFills(opts.noteText, template, scope)) {
			changes.push({
				key: `## ${f.heading}`,
				kind: f.replace ? "change" : f.insert ? "add" : "fill",
				oldValue: f.replace?.old ?? "",
				newValue: f.content,
				// Replacing text you have is never ticked by default.
				checked: !f.replace,
				section: f.heading,
				sectionInsert: f.insert,
				sectionReplace: f.replace,
			});
		}
	}
	return { changes, unchanged };
}

/** Fetches the item, renders the type's template, and offers the differences. */
export async function computeChanges(
	plugin: MediaClipperPlugin,
	file: TFile,
	result: SearchResult,
	opts: { replaceSource?: boolean } = {},
): Promise<{ data: MediaData; changes: PropChange[]; unchanged: Unchanged[] }> {
	const raw = await plugin.providers[result.provider].details(result);
	const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
	const data = prepareData(plugin, raw);
	await addGameCover(plugin, data, fm);
	const noteText = await plugin.app.vault.read(file);
	return { data, ...compareNote(plugin, fm, data, await templateText(plugin, data.mediaType), { ...opts, noteText }) };
}

/** Returns false if the item couldn't be loaded. Always shows the comparison, even when nothing differs. */
export async function updateFromResult(
	plugin: MediaClipperPlugin,
	file: TFile,
	result: SearchResult,
	opts: { replaceSource: boolean; quiet?: boolean },
): Promise<boolean> {
	const notice = new Notice("Fetching metadata…", 0);
	let res: Awaited<ReturnType<typeof computeChanges>>;
	try {
		res = await computeChanges(plugin, file, result, { replaceSource: opts.replaceSource });
	} catch (e) {
		notice.hide();
		console.error("[media-clipper]", e);
		if (!opts.quiet) new Notice(`Media Clipper: couldn't load metadata. ${errMsg(e)}`);
		return false;
	}
	notice.hide();
	const choice = await new UpdateModal(plugin, file, res.data, res.changes, res.unchanged).choose();
	if (choice === "search") {
		searchForNote(plugin, file);
		return true;
	}
	if (!choice?.length) return true;
	await applyChanges(plugin, file, choice);
	new Notice(`Updated ${choice.length} propert${choice.length === 1 ? "y" : "ies"} in "${file.basename}".`);
	return true;
}

/** Writes frontmatter changes, then section fills (each only if that section is still empty). */
export async function applyChanges(plugin: MediaClipperPlugin, file: TFile, changes: PropChange[]): Promise<void> {
	const props = changes.filter((c) => !c.section);
	const sections = changes.filter((c) => c.section);
	if (props.length) {
		await plugin.app.fileManager.processFrontMatter(file, (fm) => {
			for (const c of props) fm[c.key] = c.newValue;
		});
	}
	if (sections.length) {
		await plugin.app.vault.process(file, (text) =>
			sections.reduce((t, c) => applySectionFill(t, { heading: c.section as string, content: String(c.newValue), insert: c.sectionInsert, replace: c.sectionReplace }), text),
		);
	}
}
