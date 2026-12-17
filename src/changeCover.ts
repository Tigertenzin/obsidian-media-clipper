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
	const current = String(fm.cover ?? "").replace(/^\[\[|\]\]$/g, "");
	const url = await new CoverModal(plugin, data, current).choose();
	if (!url) return;
	let value = url;
	if (plugin.settings.coverMode === "download") {
		try {
			value = `[[${await downloadCover(plugin, url, safeFileName(file.basename))}]]`;
		} catch (e) {
			new Notice(`Media Clipper: download failed, linked the cover instead. ${errMsg(e)}`);
		}
	}
	await plugin.app.fileManager.processFrontMatter(file, (f) => {
		f.cover = value;
	});
	new Notice(`New cover set for "${file.basename}".`);
}
