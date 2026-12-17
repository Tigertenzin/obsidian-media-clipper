import { Modal, setIcon, TFile } from "obsidian";
import { ExistingNote, VaultIndex } from "../vaultIndex";
import type MediaClipperPlugin from "../main";
import { keyboardAware } from "./keyboard";
import { MEDIA_LABELS, MediaType, PROVIDER_NAMES, SearchResult } from "../types";
import { errMsg } from "../util";

type Filter = MediaType | "all";

const TYPE_ICONS: Record<MediaType, string> = {
	movie: "film",
	tv: "tv",
	anime: "sparkles",
	manga: "book-open",
	game: "gamepad-2",
	book: "book",
};

/**
 * Search box + media-type filter chips + result list with thumbnails.
 * Keyboard: type to search (debounced), ↑/↓ to move, Enter to pick, Tab / Shift+Tab to change filter.
 */
export class SearchModal extends Modal {
	private stopKeyboard: () => void = () => {};
	private input!: HTMLInputElement;
	private chipsEl!: HTMLElement;
	private listEl!: HTMLElement;
	private statusEl!: HTMLElement;
	private results: SearchResult[] = [];
	private rows: HTMLElement[] = [];
	private selected = 0;
	private timer: number | null = null;
	private searchId = 0;
	private lastQuery = "";
	private index: VaultIndex | null = null;
	private existing: (ExistingNote | null)[] = [];

	constructor(
		private plugin: MediaClipperPlugin,
		private filter: Filter,
		private onPick: (r: SearchResult) => void,
		/** openExisting: picking a result that already has a linked note opens that note (new-note mode). */
		private opts: { initialQuery?: string; title?: string; openExisting?: boolean } = {},
	) {
		super(plugin.app);
		if (filter !== "all" && !plugin.settings.types[filter].enabled) this.filter = "all";
	}

	onOpen() {
		this.stopKeyboard = keyboardAware(this);
		this.modalEl.addClass("media-clipper-search");
		this.titleEl.setText(this.opts.title ?? "New media note");
		const { contentEl } = this;

		this.input = contentEl.createEl("input", {
			type: "text",
			cls: "mc-search-input",
			attr: { placeholder: "Search by title, or paste a TMDB / AniList / IGDB / Goodreads link…", spellcheck: "false" },
		});
		this.chipsEl = contentEl.createDiv("mc-chips");
		this.statusEl = contentEl.createDiv("mc-status");
		this.listEl = contentEl.createDiv("mc-results");
		this.renderChips();

		this.input.addEventListener("input", () => this.schedule());
		this.input.addEventListener("keydown", (e) => this.onKey(e));
		window.setTimeout(() => this.input.focus(), 0);
		this.setStatus("Type to search.");
		if (this.opts.initialQuery) {
			this.input.value = this.opts.initialQuery;
			this.input.select();
			void this.runSearch();
		}
	}

	onClose() {
		this.stopKeyboard();
		if (this.timer) window.clearTimeout(this.timer);
		this.searchId++;
		this.contentEl.empty();
	}

	private filters(): Filter[] {
		return ["all", ...this.plugin.enabledTypes()];
	}

	private renderChips() {
		this.chipsEl.empty();
		for (const f of this.filters()) {
			const chip = this.chipsEl.createEl("button", { cls: "mc-chip" });
			if (f !== "all") setIcon(chip.createSpan("mc-chip-icon"), TYPE_ICONS[f]);
			chip.createSpan({ text: f === "all" ? "All" : MEDIA_LABELS[f] });
			if (f === this.filter) chip.addClass("is-active");
			chip.addEventListener("click", () => this.setFilter(f));
		}
	}

	private setFilter(f: Filter) {
		this.filter = f;
		this.plugin.settings.lastFilter = f;
		void this.plugin.saveSettings();
		this.renderChips();
		this.lastQuery = "";
		this.runSearch();
		this.input.focus();
	}

	private schedule() {
		if (this.timer) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => this.runSearch(), 450);
	}

	private onKey(e: KeyboardEvent) {
		if (e.key === "ArrowDown") {
			e.preventDefault();
			this.select(Math.min(this.selected + 1, this.results.length - 1));
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			this.select(Math.max(this.selected - 1, 0));
		} else if (e.key === "Enter") {
			e.preventDefault();
			if (this.timer || this.input.value.trim() !== this.lastQuery) {
				this.runSearch();
			} else if (this.results[this.selected]) this.pick(this.results[this.selected]);
		} else if (e.key === "Tab") {
			e.preventDefault();
			const fs = this.filters();
			const i = fs.indexOf(this.filter);
			this.setFilter(fs[(i + (e.shiftKey ? -1 : 1) + fs.length) % fs.length]);
		}
	}

	private pick(r: SearchResult) {
		const ex = this.existing[this.results.indexOf(r)];
		if (this.opts.openExisting && ex?.how === "link") {
			this.openNote(ex.file);
			return;
		}
		this.close();
		this.onPick(r);
	}

	private openNote(file: TFile) {
		this.close();
		void this.plugin.app.workspace.getLeaf(false).openFile(file);
	}

	private select(i: number) {
		if (!this.rows.length) return;
		this.rows[this.selected]?.removeClass("is-selected");
		this.selected = i;
		const row = this.rows[i];
		row?.addClass("is-selected");
		row?.scrollIntoView({ block: "nearest" });
	}

	private setStatus(text: string, error = false) {
		this.statusEl.empty();
		if (!text) return;
		this.statusEl.setText(text);
		this.statusEl.toggleClass("mc-error", error);
	}

	private async runSearch() {
		if (this.timer) {
			window.clearTimeout(this.timer);
			this.timer = null;
		}
		const query = this.input.value.trim();
		this.lastQuery = query;
		const id = ++this.searchId;
		if (!query) {
			this.showResults([], []);
			this.setStatus("Type to search.");
			return;
		}
		const types = this.filter === "all" ? this.plugin.enabledTypes() : [this.filter];
		const providers = this.plugin.providersFor(types);

		// Pasted link → skip searching.
		for (const p of providers) {
			const direct = p.fromUrl?.(query);
			if (direct) {
				this.showResults([direct], []);
				this.setStatus("Link recognised — press Enter.");
				return;
			}
		}

		this.setStatus("Searching…");
		const errors: string[] = [];
		const settled = await Promise.all(
			providers.map(async (p) => {
				const why = p.notReady();
				if (why) {
					errors.push(why);
					return [] as SearchResult[];
				}
				try {
					return await p.search(query, types);
				} catch (e) {
					console.error(`[media-clipper] ${p.id} search failed`, e);
					if (p.id === "goodreads") {
						// Backup: Open Library, enough to create the note now and switch it to Goodreads later.
						try {
							const backup = await this.plugin.providers.openlibrary.search(query, types);
							errors.push("Goodreads is blocking requests right now, so these are Open Library results (basic info). Run \"Update metadata\" on the note later to switch it to Goodreads.");
							return backup;
						} catch (e2) {
							console.error("[media-clipper] Open Library search failed", e2);
						}
					}
					errors.push(`${PROVIDER_NAMES[p.id]}: ${errMsg(e)}`);
					return [] as SearchResult[];
				}
			}),
		);
		if (id !== this.searchId) return;
		const results = settled.flat().filter((r) => types.includes(r.mediaType));
		this.showResults(results, errors);
		if (!results.length) this.setStatus(errors.length ? "" : "No results.");
		else this.setStatus("");
	}

	private showResults(results: SearchResult[], errors: string[]) {
		this.results = results;
		this.index ??= new VaultIndex(this.plugin);
		this.existing = results.map((r) => this.index!.find(r));
		this.rows = [];
		this.selected = 0;
		this.listEl.empty();
		for (const err of errors) this.listEl.createDiv({ cls: "mc-error mc-provider-error", text: err });

		const grouped = this.filter === "all" && new Set(results.map((r) => r.provider)).size > 1;
		let lastProvider = "";
		results.forEach((r, i) => {
			if (grouped && r.provider !== lastProvider) {
				this.listEl.createDiv({ cls: "mc-group", text: PROVIDER_NAMES[r.provider] });
				lastProvider = r.provider;
			}
			const row = this.listEl.createDiv("mc-result");
			const thumb = row.createDiv("mc-thumb");
			if (r.thumbnail) {
				const img = thumb.createEl("img", { attr: { src: r.thumbnail, loading: "lazy", referrerpolicy: "no-referrer" } });
				img.addEventListener("error", () => {
					img.remove();
					setIcon(thumb, TYPE_ICONS[r.mediaType]);
				});
			} else setIcon(thumb, TYPE_ICONS[r.mediaType]);

			const info = row.createDiv("mc-info");
			const titleLine = info.createDiv("mc-title");
			titleLine.createSpan({ text: r.title });
			if (r.year) titleLine.createSpan({ cls: "mc-year", text: ` (${r.year})` });
			const meta = info.createDiv("mc-meta");
			const badge = meta.createSpan({ cls: `mc-badge mc-badge-${r.mediaType}` });
			setIcon(badge.createSpan("mc-badge-icon"), TYPE_ICONS[r.mediaType]);
			badge.createSpan({ text: MEDIA_LABELS[r.mediaType] });
			meta.createSpan({ cls: "mc-provider", text: PROVIDER_NAMES[r.provider] });
			if (r.subtitle) info.createDiv({ cls: "mc-subtitle", text: r.subtitle });
			const ex = this.existing[i];
			if (ex) {
				row.addClass(ex.how === "link" ? "mc-in-vault" : "mc-maybe-in-vault");
				const line = info.createDiv("mc-existing");
				setIcon(line.createSpan("mc-existing-icon"), ex.how === "link" ? "check-circle" : "help-circle");
				line.createSpan({ text: `${ex.how === "link" ? "In your vault" : "Maybe in your vault"}: ${ex.file.basename}` });
				const open = line.createEl("button", { cls: "mc-open-note", text: "Open note" });
				open.addEventListener("click", (e) => {
					e.stopPropagation();
					this.openNote(ex.file);
				});
			}

			row.addEventListener("mousemove", () => {
				if (this.selected !== i) this.select(i);
			});
			row.addEventListener("click", () => this.pick(r));
			this.rows.push(row);
		});
		this.select(0);
	}
}
