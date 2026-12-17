import { TFile } from "obsidian";
import type MediaClipperPlugin from "./main";
import { prepareData } from "./creator";
import { PropChange } from "./diff";
import { MediaData, MediaType, ProviderId, SearchResult } from "./types";
import { addGameCover, changesFor, resultFromUrl, templateFrontmatter } from "./update";
import { errMsg } from "./util";

export interface BulkItem {
	file: TFile;
	result: SearchResult;
	changes: PropChange[];
	error?: string;
	data?: MediaData;
	/** Included when applying. */
	checked: boolean;
	scanned: boolean;
}

export interface ScanOptions {
	/** Also propose values that differ from the note (unticked). Off = only fill empty/missing. */
	includeDiffs: boolean;
	onProgress: (done: number, total: number) => void;
	cancelled: () => boolean;
}

/** Notes in a folder whose source link points at a supported site. */
export function collectNotes(
	plugin: MediaClipperPlugin,
	folder: string,
	recursive: boolean,
	types: Set<MediaType>,
): { items: BulkItem[]; withoutSource: number } {
	const prefix = folder.replace(/\/+$/, "");
	const items: BulkItem[] = [];
	let withoutSource = 0;
	for (const file of plugin.app.vault.getMarkdownFiles()) {
		const parent = file.parent?.path ?? "";
		const inFolder = !prefix || (recursive ? file.path.startsWith(prefix + "/") : parent === prefix);
		if (!inFolder) continue;
		const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter;
		if (!fm) continue;
		const src = fm[plugin.settings.sourceProperty];
		const result = typeof src === "string" ? resultFromUrl(plugin, src.trim()) : null;
		if (!result) {
			if (fm.tags || fm.rating !== undefined) withoutSource++;
			continue;
		}
		if (!types.has(result.mediaType)) continue;
		items.push({ file, result, changes: [], checked: false, scanned: false });
	}
	items.sort((a, b) => a.file.basename.localeCompare(b.file.basename));
	return { items, withoutSource };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Looks every item up (batched where the source allows) and fills in its changes. */
export async function scanNotes(plugin: MediaClipperPlugin, items: BulkItem[], opts: ScanOptions): Promise<void> {
	const templates = new Map<MediaType, string>();
	let done = 0;
	const total = items.length;

	const finish = async (item: BulkItem, data: MediaData | undefined, error?: string) => {
		item.scanned = true;
		if (error || !data) {
			item.error = error ?? "Not found on the source site (it may have been removed).";
		} else {
			try {
				const fm = plugin.app.metadataCache.getFileCache(item.file)?.frontmatter ?? {};
				prepareData(plugin, data);
				await addGameCover(plugin, data, fm);
				const all = changesFor(plugin, fm, data, await templateFrontmatter(plugin, data.mediaType, templates));
				item.data = data;
				item.changes = opts.includeDiffs ? all : all.filter((c) => c.kind === "add" || c.kind === "fill");
				item.checked = item.changes.length > 0;
			} catch (e) {
				item.error = errMsg(e);
			}
		}
		opts.onProgress(++done, total);
	};

	const byProvider = new Map<ProviderId, BulkItem[]>();
	for (const it of items) byProvider.set(it.result.provider, [...(byProvider.get(it.result.provider) ?? []), it]);

	// Each source runs its own queue so their rate limits don't hold each other up.
	await Promise.all(
		[...byProvider.entries()].map(async ([pid, list]) => {
			const provider = plugin.providers[pid];
			const why = provider.notReady();
			if (why) {
				for (const it of list) await finish(it, undefined, why);
				return;
			}
			if (provider.detailsMany) {
				const size = pid === "anilist" ? 25 : 100;
				for (let i = 0; i < list.length; i += size) {
					if (opts.cancelled()) return;
					const chunk = list.slice(i, i + size);
					try {
						const found = await provider.detailsMany(chunk.map((c) => c.result));
						for (const it of chunk) await finish(it, found.get(it.result.id));
					} catch (e) {
						for (const it of chunk) await finish(it, undefined, errMsg(e));
					}
				}
				return;
			}
			// One at a time: TMDB in parallel workers, Goodreads slowly (bot protection).
			const workers = pid === "goodreads" ? 1 : 5;
			const queue = [...list];
			await Promise.all(
				Array.from({ length: workers }, async () => {
					while (queue.length && !opts.cancelled()) {
						const it = queue.shift()!;
						try {
							await finish(it, await provider.details(it.result));
						} catch (e) {
							await finish(it, undefined, errMsg(e));
						}
						if (pid === "goodreads") await sleep(1200);
					}
				}),
			);
		}),
	);
}

/** Writes the ticked changes of the ticked notes. */
export async function applyBulk(
	plugin: MediaClipperPlugin,
	items: BulkItem[],
	onProgress: (done: number, total: number) => void,
): Promise<{ notes: number; props: number; failed: string[] }> {
	const todo = items.filter((i) => i.checked && i.changes.some((c) => c.checked));
	let props = 0;
	const failed: string[] = [];
	for (let i = 0; i < todo.length; i++) {
		const it = todo[i];
		const picked = it.changes.filter((c) => c.checked);
		try {
			await plugin.app.fileManager.processFrontMatter(it.file, (fm) => {
				for (const c of picked) fm[c.key] = c.newValue;
			});
			props += picked.length;
		} catch (e) {
			failed.push(`${it.file.path}: ${errMsg(e)}`);
		}
		onProgress(i + 1, todo.length);
	}
	return { notes: todo.length - failed.length, props, failed };
}
