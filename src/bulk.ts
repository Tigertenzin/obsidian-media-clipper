import { TFile } from "obsidian";
import type MediaClipperPlugin from "./main";
import { prepareData } from "./creator";
import { PropChange } from "./diff";
import { Confidence, CONFIDENCE_RANK, inferType, knownLink, NameHints, nameHints, parseTagList, parseTagMap, pickBest, queryVariants, ScoredMatch } from "./match";
import { MediaData, MediaType, ProviderId, SearchResult } from "./types";
import { addGameCover, applyChanges, changesFor, resultFromUrl, templateText } from "./update";
import { errMsg } from "./util";
import type { IgdbProvider } from "./providers/igdb";
import { GoodreadsPacer } from "./pacing";

export interface MatchInfo {
	confidence: Confidence;
	why: string;
	hints: NameHints;
	type: MediaType;
	oldSource?: string;
}

export interface BulkItem {
	file: TFile;
	/** For search-matched notes this starts as a placeholder (empty id) until a match is found. */
	result: SearchResult;
	changes: PropChange[];
	error?: string;
	data?: MediaData;
	/** Included when applying. */
	checked: boolean;
	scanned: boolean;
	match?: MatchInfo;
}

export interface ScanOptions {
	/** Also propose values that differ from the note (unticked). Off = only fill empty/missing. */
	includeDiffs: boolean;
	onProgress: (done: number, total: number, phase?: string) => void;
	cancelled: () => boolean;
	/** A line about waiting out a Goodreads block (null clears it). */
	onNotice?: (msg: string | null) => void;
	/** Shared between the search and details steps of one run. */
	pacer?: GoodreadsPacer;
}

export const PROVIDER_FOR: Record<MediaType, ProviderId> = {
	movie: "tmdb",
	tv: "tmdb",
	anime: "anilist",
	manga: "anilist",
	game: "igdb",
	book: "goodreads",
};

const fmOf = (plugin: MediaClipperPlugin, file: TFile) => plugin.app.metadataCache.getFileCache(file)?.frontmatter;

function inFolder(file: TFile, folder: string, recursive: boolean): boolean {
	const prefix = folder.replace(/\/+$/, "");
	if (!prefix) return true;
	return recursive ? file.path.startsWith(prefix + "/") : (file.parent?.path ?? "") === prefix;
}

/** Notes whose source link points at a supported site. */
export function collectNotes(
	plugin: MediaClipperPlugin,
	folder: string,
	recursive: boolean,
	types: Set<MediaType>,
): { items: BulkItem[]; withoutSource: number } {
	const items: BulkItem[] = [];
	let withoutSource = 0;
	const tagMap = parseTagMap(plugin.settings.tagTypeMap);
	for (const file of plugin.app.vault.getMarkdownFiles()) {
		if (!inFolder(file, folder, recursive)) continue;
		const fm = fmOf(plugin, file);
		if (!fm) continue;
		const src = fm[plugin.settings.sourceProperty];
		const result = typeof src === "string" ? resultFromUrl(plugin, src.trim()) : null;
		if (!result) {
			if (inferType(fm, tagMap)) withoutSource++;
			continue;
		}
		if (!types.has(result.mediaType)) continue;
		items.push({ file, result, changes: [], checked: false, scanned: false });
	}
	items.sort((a, b) => a.file.basename.localeCompare(b.file.basename));
	return { items, withoutSource };
}

/** Notes with no usable source link whose tags say what they are — candidates for matching by search. */
export function collectUnlinked(
	plugin: MediaClipperPlugin,
	folder: string,
	recursive: boolean,
	types: Set<MediaType>,
): { items: BulkItem[]; linked: number } {
	const items: BulkItem[] = [];
	let linked = 0;
	const tagMap = parseTagMap(plugin.settings.tagTypeMap);
	const skip = parseTagList(plugin.settings.matchSkipTags);
	for (const file of plugin.app.vault.getMarkdownFiles()) {
		if (!inFolder(file, folder, recursive)) continue;
		const fm = fmOf(plugin, file);
		if (!fm) continue;
		const type = inferType(fm, tagMap, skip);
		if (!type || !types.has(type)) continue;
		const src = fm[plugin.settings.sourceProperty];
		const srcStr = typeof src === "string" ? src.trim() : "";
		if (srcStr && resultFromUrl(plugin, srcStr)) {
			linked++;
			continue;
		}
		const hints = nameHints(file.basename, type, fm);
		items.push({
			file,
			result: { provider: PROVIDER_FOR[type], mediaType: type, id: "", title: hints.query },
			changes: [],
			checked: false,
			scanned: false,
			match: { confidence: "none", why: "", hints, type, oldSource: srcStr || undefined },
		});
	}
	items.sort((a, b) => a.file.basename.localeCompare(b.file.basename));
	return { items, linked };
}

/** Works out the changes for one item from its fetched data. */
export async function finishItem(
	plugin: MediaClipperPlugin,
	item: BulkItem,
	data: MediaData | undefined,
	opts: { includeDiffs: boolean; replaceSource: boolean; templates?: Map<MediaType, string>; autoTick?: Confidence },
	error?: string,
): Promise<void> {
	item.scanned = true;
	item.error = undefined;
	if (error || !data) {
		item.error = error ?? "Not found on the source site (it may have been removed).";
		item.changes = [];
		item.checked = false;
		return;
	}
	try {
		const fm = fmOf(plugin, item.file) ?? {};
		prepareData(plugin, data);
		await addGameCover(plugin, data, fm);
		const all = changesFor(plugin, fm, data, await templateText(plugin, data.mediaType, opts.templates), {
			replaceSource: opts.replaceSource,
			noteText: await plugin.app.vault.cachedRead(item.file),
		});
		const sourceKey = plugin.settings.sourceProperty;
		item.data = data;
		item.changes = opts.includeDiffs
			? all
			: all.filter((c) => c.kind === "add" || c.kind === "fill" || c.key === sourceKey || (c.key === "tags" && c.kind === "merge"));
		const sureEnough = !item.match || CONFIDENCE_RANK[item.match.confidence] >= CONFIDENCE_RANK[opts.autoTick ?? "high"];
		item.checked = item.changes.length > 0 && sureEnough;
	} catch (e) {
		item.error = errMsg(e);
	}
}

/** Fetches details for items that have a result (batched where the source allows), then finishes each. */
async function fetchAll(
	plugin: MediaClipperPlugin,
	items: BulkItem[],
	opts: ScanOptions,
	finish: (item: BulkItem, data: MediaData | undefined, error?: string) => Promise<void>,
): Promise<void> {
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
							let data: MediaData;
							if (pid === "goodreads") {
								// No fallback to the search result's basic info in bulk: wait out blocks instead.
								const r = { ...it.result, extra: undefined };
								data = await pacerFor(opts).run("page", () => provider.details(r));
							} else data = await provider.details(it.result);
							await finish(it, data);
						} catch (e) {
							if (opts.cancelled()) return;
							await finish(it, undefined, errMsg(e));
						}
					}
				}),
			);
		}),
	);
}

/** One Goodreads pacer per bulk run, so searches and book pages share its spacing and pauses. */
function pacerFor(opts: ScanOptions): GoodreadsPacer {
	opts.pacer ??= new GoodreadsPacer({ cancelled: opts.cancelled, notice: opts.onNotice });
	return opts.pacer;
}

/** Bulk update by source link: look every item up and fill in its changes. */
export async function scanNotes(plugin: MediaClipperPlugin, items: BulkItem[], opts: ScanOptions): Promise<void> {
	pacerFor(opts);
	const templates = new Map<MediaType, string>();
	let done = 0;
	await fetchAll(plugin, items, opts, async (it, data, error) => {
		await finishItem(plugin, it, data, { includeDiffs: opts.includeDiffs, replaceSource: false, templates }, error);
		opts.onProgress(++done, items.length);
	});
}

/**
 * Bulk match by search: resolve Steam/RAWG links exactly, search the rest by name,
 * then fetch details for the matches and work out the changes (including the new source link).
 */
export async function matchNotes(plugin: MediaClipperPlugin, items: BulkItem[], opts: ScanOptions & { autoTick: Confidence }): Promise<void> {
	const total = items.length;
	let matched = 0;
	const step = () => opts.onProgress(++matched, total, "Matching");
	pacerFor(opts);

	// 1. Steam store links → IGDB by app id; RAWG links → IGDB by the same slug.
	const igdb = plugin.providers.igdb as IgdbProvider;
	const pending: BulkItem[] = [];
	const steamItems: [BulkItem, string][] = [];
	const rawgItems: [BulkItem, string][] = [];
	for (const it of items) {
		const link = it.match?.oldSource ? knownLink(it.match.oldSource) : null;
		if (link?.kind === "steam" && it.match?.type === "game") steamItems.push([it, link.appId]);
		else if (link?.kind === "rawg" && it.match?.type === "game") rawgItems.push([it, link.slug]);
		else pending.push(it);
	}
	if ((steamItems.length || rawgItems.length) && !plugin.providers.igdb.notReady()) {
		try {
			const bySteam: Map<string, string> = steamItems.length ? await igdb.gameIdsBySteamAppIds(steamItems.map(([, a]) => a)) : new Map();
			for (const [it, appId] of steamItems) {
				const id = bySteam.get(appId);
				if (id) {
					it.result = { ...it.result, provider: "igdb", id };
					it.match!.confidence = "exact";
					it.match!.why = "same Steam app";
					step();
				} else pending.push(it);
			}
			const slugs: Map<string, MediaData> = rawgItems.length
				? await plugin.providers.igdb.detailsMany!(rawgItems.map(([, s]) => ({ provider: "igdb", mediaType: "game", id: `slug:${s}`, title: "" })))
				: new Map();
			for (const [it, slug] of rawgItems) {
				if (slugs.has(`slug:${slug}`)) {
					it.result = { ...it.result, provider: "igdb", id: `slug:${slug}` };
					it.match!.confidence = "exact";
					it.match!.why = "same name as the RAWG link";
					step();
				} else pending.push(it);
			}
		} catch (e) {
			console.warn("[media-clipper] Steam/RAWG lookup failed, falling back to search", e);
			for (const [it] of [...steamItems, ...rawgItems]) if (!it.result.id && !pending.includes(it)) pending.push(it);
		}
	} else pending.push(...steamItems.map(([i]) => i), ...rawgItems.map(([i]) => i));

	// 2. Search by name, one queue per source.
	const bySource = new Map<ProviderId, BulkItem[]>();
	for (const it of pending) bySource.set(it.result.provider, [...(bySource.get(it.result.provider) ?? []), it]);
	await Promise.all(
		[...bySource.entries()].map(async ([pid, list]) => {
			const provider = plugin.providers[pid];
			const why = provider.notReady();
			const workers = pid === "tmdb" ? 4 : pid === "igdb" ? 2 : 1;
			const queue = [...list];
			await Promise.all(
				Array.from({ length: workers }, async () => {
					while (queue.length && !opts.cancelled()) {
						const it = queue.shift()!;
						const m = it.match!;
						try {
							if (why) throw new Error(why);
							// Try the name variants until one gives a reasonably sure match.
							let best: ScoredMatch | null = null;
							for (const q of queryVariants(m.hints, m.type)) {
								const results =
									pid === "goodreads" ? await pacerFor(opts).run("search", () => provider.search(q, [m.type])) : await provider.search(q, [m.type]);
								const found = pickBest(results, m.hints);
								if (found && (!best || found.score > best.score)) best = found;
								if (best && CONFIDENCE_RANK[best.confidence] >= CONFIDENCE_RANK.medium) break;
							}
							if (!best || best.confidence === "none") {
								it.error = `No match found for "${m.hints.query}"`;
								it.scanned = true;
							} else {
								it.result = best.result;
								m.confidence = best.confidence;
								m.why = best.why;
							}
						} catch (e) {
							if (opts.cancelled()) return;
							it.error = errMsg(e);
							it.scanned = true;
						}
						step();
					}
				}),
			);
		}),
	);
	if (opts.cancelled()) return;

	// 3. Details for everything matched.
	const toFetch = items.filter((i) => i.result.id && !i.error);
	const templates = new Map<MediaType, string>();
	let done = 0;
	await fetchAll(plugin, toFetch, opts, async (it, data, error) => {
		await finishItem(plugin, it, data, { includeDiffs: opts.includeDiffs, replaceSource: true, templates, autoTick: opts.autoTick }, error);
		opts.onProgress(++done, toFetch.length, "Fetching details");
	});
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
			await applyChanges(plugin, it.file, picked);
			props += picked.length;
		} catch (e) {
			failed.push(`${it.file.path}: ${errMsg(e)}`);
		}
		onProgress(i + 1, todo.length);
	}
	return { notes: todo.length - failed.length, props, failed };
}
