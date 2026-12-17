import { Notice, TFile } from "obsidian";
import type MediaClipperPlugin from "./main";
import { downloadCover } from "./creator";
import { nameHints } from "./match";
import { MediaData } from "./types";
import { resultFromUrl } from "./update";
import { CoverModal } from "./ui/CoverModal";
import { errMsg, safeFileName } from "./util";

/** Command: pick a different cover for the current note (games, books, movies, TV; anime/manga has one). */
export async function changeCover(plugin: MediaClipperPlugin, file?: TFile | null): Promise<void> {
	file ??= plugin.app.workspace.getActiveFile();
	if (!file || file.extension !== "md") {
		new Notice("Media Clipper: open a note first.");
		return;
	}
	const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
	const src = fm[plugin.settings.sourceProperty];
	const result = typeof src === "string" ? resultFromUrl(plugin, src.trim()) : null;
	if (!result) {
		new Notice('Media Clipper: this note needs a TMDB / AniList / IGDB / Goodreads source link first — run "Update metadata of current note" to match it.');
		return;
	}
	const notice = new Notice("Loading…", 0);
	let data: MediaData;
	try {
		data = await plugin.providers[result.provider].details(result);
	} catch (e) {
		// e.g. Goodreads blocking the book page: carry on with what the note knows (Open Library covers still work).
		console.warn("[media-clipper] details failed, using the note's own info", e);
		const hints = nameHints(file.basename, result.mediaType, fm);
		data = {
			mediaType: result.mediaType,
			provider: result.provider,
			id: result.id,
			title: hints.query,
			author: hints.author ?? "",
			url: String(src),
			cover: String(fm.cover ?? ""),
			genres: [],
			description: "",
			year: hints.year ?? "",
		};
		if (result.provider !== "goodreads") {
			notice.hide();
			new Notice(`Media Clipper: couldn't load it. ${errMsg(e)}`);
			return;
		}
	}
	notice.hide();

	const coverValue = String(fm.cover ?? "");
	const local = localCover(plugin, file, coverValue);
	const usedBy = local ? otherNotesUsing(plugin, local, file) : [];
	const current = local ? plugin.app.vault.getResourcePath(local) : coverValue;
	const choice = await new CoverModal(plugin, data, current, {
		local: local ? { path: local.path, usedBy: usedBy.map((f) => f.basename) } : undefined,
		// Keep a note's covers local if they already were.
		download: plugin.settings.coverMode === "download" || !!local,
	}).choose();
	if (!choice) return;

	let value = choice.url;
	let newLocal: TFile | null = null;
	if (choice.download) {
		try {
			const path = await downloadCover(plugin, choice.url, safeFileName(file.basename));
			newLocal = plugin.app.vault.getAbstractFileByPath(path) as TFile | null;
			value = `[[${path}]]`;
		} catch (e) {
			new Notice(`Media Clipper: download failed, linked the cover instead. ${errMsg(e)}`);
		}
	}
	await plugin.app.fileManager.processFrontMatter(file, (f) => {
		f.cover = value;
	});

	// The old downloaded image: to the trash, unless another note still uses it.
	let trashed = "";
	if (local && choice.trashOld && usedBy.length === 0) {
		const oldPath = local.path;
		await plugin.app.fileManager.trashFile(local);
		trashed = ` The old image (${oldPath}) was moved to the trash.`;
		// The new download may have got a "2" suffix because the old file was in the way — take the old name back.
		if (newLocal && newLocal.parent?.path === local.parent?.path && newLocal.extension === local.extension && !plugin.app.vault.getAbstractFileByPath(oldPath)) {
			await plugin.app.fileManager.renameFile(newLocal, oldPath);
			// Don't rely on "Automatically update internal links" being on.
			await plugin.app.fileManager.processFrontMatter(file, (f) => {
				f.cover = `[[${oldPath}]]`;
			});
		}
	} else if (local && usedBy.length) {
		trashed = ` The old image was kept: ${usedBy.length} other note${usedBy.length === 1 ? " uses" : "s use"} it.`;
	}
	new Notice(`New cover set for "${file.basename}".${trashed}`, 8000);
}

/** The vault image a cover property points at ("[[path]]", "![[path|alias]]" or a plain vault path), if any. */
export function localCover(plugin: MediaClipperPlugin, note: TFile, value: string): TFile | null {
	const v = value.trim();
	if (!v || /^https?:\/\//i.test(v)) return null;
	const link = v.replace(/^!?\[\[/, "").replace(/\]\]$/, "").split("|")[0].trim();
	const f = plugin.app.metadataCache.getFirstLinkpathDest(link, note.path) ?? plugin.app.vault.getAbstractFileByPath(link);
	return f instanceof TFile && /^(png|jpe?g|webp|gif|avif|bmp|svg)$/i.test(f.extension) ? f : null;
}

/** Other notes that link to or embed this file (frontmatter links included). */
export function otherNotesUsing(plugin: MediaClipperPlugin, target: TFile, except: TFile): TFile[] {
	const out = new Set<string>();
	for (const [src, dests] of Object.entries(plugin.app.metadataCache.resolvedLinks)) {
		if (src !== except.path && dests[target.path]) out.add(src);
	}
	// Belt and braces: frontmatter links straight from each note's cache.
	for (const f of plugin.app.vault.getMarkdownFiles()) {
		if (f.path === except.path || out.has(f.path)) continue;
		const links = plugin.app.metadataCache.getFileCache(f)?.frontmatterLinks ?? [];
		if (links.some((l) => plugin.app.metadataCache.getFirstLinkpathDest(l.link, f.path)?.path === target.path)) out.add(f.path);
	}
	return [...out].map((p) => plugin.app.vault.getAbstractFileByPath(p)).filter((f): f is TFile => f instanceof TFile);
}
