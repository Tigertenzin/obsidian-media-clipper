import { Modal, Setting } from "obsidian";
import type MediaClipperPlugin from "../main";
import { keyboardAware } from "./keyboard";
import { CoverGroup, CoverOption, goodreadsCovers, openLibraryCovers, tmdbPosters } from "../covers";
import { SgdbGame } from "../providers/steamgriddb";
import { MediaData } from "../types";
import { errMsg } from "../util";

/**
 * Pick a new cover for an existing note. Sources depend on the type (see covers.ts);
 * games also get a SteamGridDB search to switch to a different game entry.
 * Resolves with the chosen image URL, or null.
 */
export interface CoverChoice {
	url: string;
	/** Save the new cover into the vault. */
	download: boolean;
	/** Move the old downloaded image to the trash. */
	trashOld: boolean;
}

export class CoverModal extends Modal {
	private stopKeyboard: () => void = () => {};
	private resolve!: (c: CoverChoice | null) => void;
	private download: boolean;
	private trashOld = true;
	private done = false;
	private selected: string;
	private tiles: { url: string; el: HTMLElement }[] = [];
	private groupsEl!: HTMLElement;
	private chooseBtn?: HTMLButtonElement;

	constructor(
		private plugin: MediaClipperPlugin,
		private data: MediaData,
		/** Something an <img> can show: a web URL, or the vault resource path of a downloaded cover. */
		private current: string,
		private opts: { local?: { path: string; usedBy: string[] }; download: boolean },
	) {
		super(plugin.app);
		this.selected = current;
		this.download = opts.download;
	}

	choose(): Promise<CoverChoice | null> {
		return new Promise((res) => {
			this.resolve = res;
			this.open();
		});
	}

	onOpen() {
		this.stopKeyboard = keyboardAware(this);
		this.modalEl.addClass("media-clipper-review");
		this.titleEl.setText(`Cover: ${this.data.title}${this.data.year ? ` (${this.data.year})` : ""}`);
		const { contentEl } = this;

		if (this.current) {
			const cur = contentEl.createDiv("mc-current-cover");
			cur.createEl("img", { attr: { src: this.current, referrerpolicy: "no-referrer" } });
			const info = cur.createDiv();
			info.createDiv({ cls: "mc-meta", text: "Current cover — pick a new one below." });
			const local = this.opts.local;
			if (local) {
				info.createDiv({ cls: "mc-local-note", text: `This is a downloaded image in your vault: ${local.path}` });
				if (local.usedBy.length) {
					info.createDiv({
						cls: "mc-local-warn",
						text: `It's also used by ${local.usedBy.slice(0, 3).join(", ")}${local.usedBy.length > 3 ? ` and ${local.usedBy.length - 3} more` : ""}, so it will be kept.`,
					});
				}
			}
		}
		this.groupsEl = contentEl.createDiv();

		// Any image URL.
		new Setting(contentEl)
			.setName("Or use an image link")
			.addText((t) => {
				t.setPlaceholder("https://…");
				t.onChange((v) => {
					if (/^https?:\/\/\S+$/.test(v.trim())) this.select(v.trim());
				});
			});

		new Setting(contentEl)
			.setName("Save the new cover in the vault")
			.setDesc(`Downloads it into ${this.plugin.settings.coverFolder || "the cover folder"} instead of linking to it online.`)
			.addToggle((t) => t.setValue(this.download).onChange((v) => (this.download = v)));
		if (this.opts.local && !this.opts.local.usedBy.length) {
			new Setting(contentEl)
				.setName("Move the old image to the trash")
				.setDesc(`${this.opts.local.path} — follows your "Deleted files" setting (system or Obsidian trash), so it can be restored.`)
				.addToggle((t) => t.setValue(this.trashOld).onChange((v) => (this.trashOld = v)));
		}

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) => {
				this.chooseBtn = b.buttonEl;
				b.setButtonText("Use this cover")
					.setCta()
					.onClick(() => {
						this.done = true;
						this.resolve(
							this.selected && this.selected !== this.current
								? { url: this.selected, download: this.download, trashOld: this.trashOld && !this.opts.local?.usedBy.length }
								: null,
						);
						this.close();
					});
			});
		this.refreshButton();
		void this.load();
	}

	onClose() {
		this.stopKeyboard();
		if (!this.done) this.resolve(null);
		this.contentEl.empty();
	}

	private refreshButton() {
		if (this.chooseBtn) this.chooseBtn.disabled = !this.selected || this.selected === this.current;
	}

	private select(url: string) {
		this.selected = url;
		for (const t of this.tiles) t.el.toggleClass("is-selected", t.url === url);
		this.refreshButton();
	}

	private async load() {
		const d = this.data;
		const loaders: { name: string; run: () => Promise<CoverGroup> }[] = [];
		if (d.mediaType === "game") {
			this.buildSgdbSection();
			if (d.coverIgdb) loaders.push({ name: "IGDB", run: async () => ({ name: "IGDB", options: [{ url: d.coverIgdb as string, thumb: d.coverIgdb as string, label: "IGDB cover" }] }) });
		} else if (d.mediaType === "book") {
			if (d.provider === "goodreads") loaders.push({ name: "Goodreads", run: () => goodreadsCovers(d) });
			loaders.push({ name: "Open Library editions", run: () => openLibraryCovers(d) });
		} else if (d.mediaType === "movie" || d.mediaType === "tv") {
			loaders.push({ name: "TMDB posters", run: () => tmdbPosters(this.plugin, d) });
		} else {
			loaders.push({
				name: "AniList",
				run: async () => ({
					name: "AniList",
					options: d.cover ? [{ url: d.cover, thumb: d.cover, label: "AniList cover" }] : [],
					note: "AniList only has one cover per entry — paste an image link below to use something else.",
				}),
			});
		}
		await Promise.all(
			loaders.map(async (l) => {
				const el = this.groupsEl.createDiv("mc-cover-group");
				el.createEl("h4", { text: l.name });
				const grid = el.createDiv({ cls: "mc-cover-grid", text: "Loading…" });
				try {
					const g = await l.run();
					if (g.note) el.insertAfter(createDiv({ cls: "setting-item-description", text: g.note }), el.firstChild as HTMLElement);
					this.fillGrid(grid, g.options);
				} catch (e) {
					grid.setText(`Couldn't load: ${errMsg(e)}`);
				}
			}),
		);
	}

	private fillGrid(grid: HTMLElement, options: CoverOption[]) {
		grid.empty();
		if (!options.length) {
			grid.setText("No covers found.");
			return;
		}
		for (const o of options) {
			const tile = grid.createDiv("mc-cover");
			tile.createEl("img", { attr: { src: o.thumb, loading: "lazy", referrerpolicy: "no-referrer" } });
			tile.createDiv({ cls: "mc-cover-label", text: o.label });
			tile.setAttr("title", o.label);
			tile.toggleClass("is-selected", o.url === this.selected);
			tile.addEventListener("click", () => this.select(o.url));
			this.tiles.push({ url: o.url, el: tile });
		}
	}

	// ---------- games: SteamGridDB

	private buildSgdbSection() {
		const el = this.groupsEl.createDiv("mc-cover-group");
		el.createEl("h4", { text: "SteamGridDB" });
		if (!this.plugin.sgdb.ready()) {
			el.createDiv({ cls: "setting-item-description", text: "Add a SteamGridDB key in settings to see its covers." });
			return;
		}
		const matchEl = el.createDiv("mc-sgdb-match");
		const input = el.createDiv("mc-sgdb-search").createEl("input", { type: "text", attr: { placeholder: "Search SteamGridDB for a different game…" } });
		const resultsEl = el.createDiv("mc-sgdb-results");
		const grid = el.createDiv({ cls: "mc-cover-grid", text: "Finding covers…" });
		const loadGame = async (g: SgdbGame) => {
			matchEl.setText(`SteamGridDB match: ${g.name}${g.year ? ` (${g.year})` : ""}`);
			grid.setText("Loading covers…");
			try {
				const grids = await this.plugin.sgdb.grids(g.id);
				this.fillGrid(
					grid,
					grids.slice(0, 36).map((x) => ({ url: x.url, thumb: x.thumb, label: `${x.style}${x.author ? ` · ${x.author}` : ""}` })),
				);
			} catch (e) {
				grid.setText(`SteamGridDB: ${errMsg(e)}`);
			}
		};
		input.addEventListener("keydown", async (e) => {
			if (e.key !== "Enter") return;
			e.preventDefault();
			resultsEl.setText("Searching…");
			try {
				const games = await this.plugin.sgdb.search(input.value);
				resultsEl.empty();
				if (!games.length) resultsEl.setText("No matches.");
				for (const g of games.slice(0, 8)) {
					const b = resultsEl.createEl("button", { cls: "mc-chip", text: `${g.name}${g.year ? ` (${g.year})` : ""}` });
					b.addEventListener("click", () => {
						resultsEl.empty();
						void loadGame(g);
					});
				}
			} catch (err) {
				resultsEl.setText(`SteamGridDB: ${errMsg(err)}`);
			}
		});
		void (async () => {
			try {
				const g = await this.plugin.sgdb.match(this.data.title, (this.data.steamAppId as string) || undefined);
				if (g) await loadGame(g);
				else {
					matchEl.setText("No SteamGridDB match — search above.");
					grid.empty();
				}
			} catch (e) {
				matchEl.setText(`SteamGridDB: ${errMsg(e)}`);
				grid.empty();
			}
		})();
	}
}
