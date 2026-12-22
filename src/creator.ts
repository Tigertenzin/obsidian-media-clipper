import { moment, normalizePath, Notice, TFile, TFolder } from "obsidian";
import type MediaClipperPlugin from "./main";
import { httpBinary } from "./http";
import { DEFAULT_TEMPLATES } from "./template/defaults";
import { render } from "./template/engine";
import { renderNote } from "./template/note";
import { repairTemplate } from "./template/repair";
import { MEDIA_LABELS, MEDIA_TYPES, MediaData, MediaType, SearchResult } from "./types";
import { errMsg, safeFileName } from "./util";
import { processGenres } from "./genres";
import { VaultIndex } from "./vaultIndex";
import { knownStatuses } from "./status";
import { ReviewModal } from "./ui/ReviewModal";

/** The type's own template folder, or the shared one. */
export function templateFolder(plugin: MediaClipperPlugin, type: MediaType): string {
	return plugin.settings.types[type].templateFolder.trim() || plugin.settings.templateFolder.trim();
}

export function templatePath(plugin: MediaClipperPlugin, type: MediaType): string {
	return normalizePath(`${templateFolder(plugin, type)}/${type}.md`);
}

/** Call before changing a template folder setting: notes where the existing templates are. */
export function rememberTemplates(plugin: MediaClipperPlugin): void {
	for (const type of MEDIA_TYPES) {
		const path = templatePath(plugin, type);
		if (plugin.app.vault.getAbstractFileByPath(path) instanceof TFile) plugin.settings.previousTemplates[type] = path;
	}
}

/** The type's template in its previous folder, if it hasn't been moved to the current one yet. */
export function templateToMove(plugin: MediaClipperPlugin, type: MediaType): TFile | null {
	const { vault } = plugin.app;
	const previous = plugin.settings.previousTemplates[type];
	if (!previous || vault.getAbstractFileByPath(templatePath(plugin, type))) return null;
	const file = vault.getAbstractFileByPath(previous);
	return file instanceof TFile ? file : null;
}

export async function ensureFolder(plugin: MediaClipperPlugin, folder: string): Promise<void> {
	const path = normalizePath(folder);
	if (!path || path === "/") return;
	const existing = plugin.app.vault.getAbstractFileByPath(path);
	if (existing instanceof TFolder) return;
	if (existing) throw new Error(`"${path}" exists and is not a folder`);
	await plugin.app.vault.createFolder(path);
}

/** Reads the template file for a type, moving it from its previous folder or writing the default first if it's missing. */
export async function loadTemplate(plugin: MediaClipperPlugin, type: MediaType): Promise<string> {
	await ensureTemplate(plugin, type);
	const path = templatePath(plugin, type);
	const file = plugin.app.vault.getAbstractFileByPath(path);
	if (file instanceof TFile) {
		const text = await plugin.app.vault.read(file);
		// Obsidian rewrites unquoted {{…}} in frontmatter when a template is edited in the Properties view.
		const fixed = repairTemplate(text);
		if (fixed.repaired) {
			await plugin.app.vault.modify(file, fixed.text);
			new Notice(`Media Clipper: fixed ${path} — Obsidian had rewritten some {{…}} properties. They're quoted now so it won't happen again.`, 10000);
		}
		return fixed.text;
	}
	return DEFAULT_TEMPLATES[type];
}

/**
 * Makes sure the type's template is in its folder. After a folder change the existing template is
 * moved there, so edits aren't lost; otherwise the built-in default is written.
 */
export async function ensureTemplate(plugin: MediaClipperPlugin, type: MediaType): Promise<"exists" | "moved" | "created"> {
	const path = templatePath(plugin, type);
	if (plugin.app.vault.getAbstractFileByPath(path) instanceof TFile) return "exists";
	const previous = templateToMove(plugin, type);
	if (!previous) {
		await writeDefaultTemplate(plugin, type);
		return "created";
	}
	await ensureFolder(plugin, templateFolder(plugin, type));
	await plugin.app.fileManager.renameFile(previous, path);
	return "moved";
}

/** Writes the built-in default, replacing the template if there is one. */
export async function writeDefaultTemplate(plugin: MediaClipperPlugin, type: MediaType): Promise<void> {
	const path = templatePath(plugin, type);
	const file = plugin.app.vault.getAbstractFileByPath(path);
	if (file instanceof TFile) {
		await plugin.app.vault.modify(file, DEFAULT_TEMPLATES[type]);
		return;
	}
	await ensureFolder(plugin, templateFolder(plugin, type));
	await plugin.app.vault.create(path, DEFAULT_TEMPLATES[type]);
}

/** Genre clean-up (TMDB split, rename map) and the genre picker's starting point. */
export function prepareData(plugin: MediaClipperPlugin, data: MediaData): MediaData {
	const s = plugin.settings;
	data.genres = processGenres(data.genres, data.provider, { splitTmdb: s.splitTmdbGenres, map: s.genreMap });
	data.allGenres = [...data.genres];
	if (s.types[data.mediaType].genrePicker === "none") data.genres = [];
	// {{originTag}}: e.g. "manhwa" for Korean, "manhua" for Chinese AniList entries; empty otherwise.
	if (data.provider === "anilist") {
		const country = String(data.country ?? "").toUpperCase();
		const line = s.originTags.split("\n").map((l) => l.split(":")).find(([c]) => c?.trim().toUpperCase() === country);
		data.originTag = line?.[1]?.trim() ?? "";
	}
	if (data.mediaType === "game") {
		const devs = (data.developers as string[]) ?? [];
		const pubs = (data.publishers as string[]) ?? [];
		// "pick" starts from the first entry; the review step lets you change it.
		data.developer = s.companyMode === "all" ? devs.join(", ") : devs[0] ?? "";
		data.publisher = s.companyMode === "all" ? pubs.join(", ") : pubs[0] ?? "";
	}
	return data;
}

export function buildScope(data: MediaData): Record<string, unknown> {
	return {
		...data,
		mediaLabel: MEDIA_LABELS[data.mediaType],
		date: moment().format("YYYY-MM-DD"),
		today: moment().format("YYYY-MM-DD"),
		time: moment().format("YYYY-MM-DDTHH:mm"),
	};
}

/** Fetch details → (games: find SteamGridDB covers) → optional review step → write the note. */
export async function createNoteFor(plugin: MediaClipperPlugin, result: SearchResult): Promise<void> {
	// Already have a note linked to this entry (e.g. picked from a pasted link)? Open it.
	const existing = new VaultIndex(plugin).find(result);
	if (existing?.how === "link") {
		new Notice(`You already have a note for this: "${existing.file.basename}".`);
		await plugin.app.workspace.getLeaf(false).openFile(existing.file);
		return;
	}
	const provider = plugin.providers[result.provider];
	const notice = new Notice(`Fetching ${result.title}…`, 0);
	let data: MediaData;
	try {
		data = await provider.details(result);
	} catch (e) {
		notice.hide();
		console.error("[media-clipper]", e);
		new Notice(`Media Clipper: couldn't load details. ${errMsg(e)}`);
		return;
	}
	notice.hide();

	prepareData(plugin, data);
	const type = data.mediaType;
	const typeSettings = plugin.settings.types[type];

	const wantCoverPicker = type === "game" && plugin.sgdb.ready();
	let status = typeSettings.defaultStatus;
	const statusPicker = plugin.settings.askStatus && !!plugin.settings.statusProperty;
	const companyPicker =
		type === "game" &&
		plugin.settings.companyMode === "pick" &&
		(((data.developers as string[]) ?? []).length > 1 || ((data.publishers as string[]) ?? []).length > 1);
	if (wantCoverPicker || companyPicker || statusPicker || typeSettings.genrePicker !== "off") {
		const choice = await new ReviewModal(plugin, data, {
			coverPicker: wantCoverPicker,
			genrePicker: typeSettings.genrePicker,
			companyPicker,
			status: statusPicker ? { values: knownStatuses(plugin), selected: status } : undefined,
		}).choose();
		if (!choice) return;
		data.cover = choice.cover;
		data.genres = choice.genres;
		if (choice.sgdbGameId) data.sgdbId = choice.sgdbGameId;
		if (choice.developer !== undefined) data.developer = choice.developer;
		if (choice.publisher !== undefined) data.publisher = choice.publisher;
		if (choice.status !== undefined) status = choice.status;
	}

	if (data.partial) {
		new Notice(
			data.provider === "openlibrary"
				? "Goodreads is unavailable, so this note uses Open Library's basic info. Run \"Update metadata\" on it later to switch it to Goodreads."
				: "Goodreads blocked the book page, so this note has basic info only. Run \"Update metadata\" on it later to fill in the rest.",
			10000,
		);
	}
	try {
		const file = await writeNote(plugin, data, status);
		if (file && plugin.settings.openAfterCreate) await plugin.app.workspace.getLeaf(false).openFile(file);
	} catch (e) {
		console.error("[media-clipper]", e);
		new Notice(`Media Clipper: couldn't create the note. ${errMsg(e)}`);
	}
}

/** `status`: written to the status property (as a one-item list, like your notes), replacing the template's value. */
export async function writeNote(plugin: MediaClipperPlugin, data: MediaData, status?: string): Promise<TFile | null> {
	const ts = plugin.settings.types[data.mediaType];
	data.coverUrl = data.cover;
	const scope = buildScope(data);

	const name = safeFileName(render(ts.fileName || "{{title}}", scope)) || safeFileName(data.title) || "Untitled";
	const folder = ts.folder.trim() || plugin.settings.defaultFolder.trim();
	await ensureFolder(plugin, folder);
	const path = normalizePath(`${folder}/${name}.md`);
	const existing = plugin.app.vault.getAbstractFileByPath(path);
	if (existing instanceof TFile) {
		new Notice(`"${name}" already exists — opened it instead.`);
		return existing;
	}

	if (plugin.settings.coverMode === "download" && data.cover) {
		try {
			const local = await downloadCover(plugin, data.cover, name);
			scope.coverPath = local;
			scope.cover = `[[${local}]]`;
		} catch (e) {
			console.warn("[media-clipper] cover download failed, keeping the link", e);
			new Notice("Media Clipper: cover download failed, linked it instead.");
		}
	}

	const template = await loadTemplate(plugin, data.mediaType);
	const prop = plugin.settings.statusProperty.trim();
	const note = renderNote(template, scope, prop && status ? { [prop]: [status] } : {});
	return plugin.app.vault.create(path, note.text);
}

export async function downloadCover(plugin: MediaClipperPlugin, url: string, name: string): Promise<string> {
	const { data, contentType } = await httpBinary(url);
	const ext =
		/png/.test(contentType) ? "png" : /webp/.test(contentType) ? "webp" : /gif/.test(contentType) ? "gif" : (url.match(/\.(png|jpe?g|webp|gif)(?:\?|$)/i)?.[1] ?? "jpg").toLowerCase();
	await ensureFolder(plugin, plugin.settings.coverFolder);
	let path = normalizePath(`${plugin.settings.coverFolder}/${name}.${ext}`);
	for (let i = 2; plugin.app.vault.getAbstractFileByPath(path); i++) {
		path = normalizePath(`${plugin.settings.coverFolder}/${name} ${i}.${ext}`);
	}
	await plugin.app.vault.createBinary(path, data);
	return path;
}
