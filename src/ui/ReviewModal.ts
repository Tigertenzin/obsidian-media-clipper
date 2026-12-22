import { Modal, Setting } from "obsidian";
import type MediaClipperPlugin from "../main";
import { keyboardAware } from "./keyboard";
import { GenrePicker } from "../settings";
import { SgdbGame, SgdbGrid } from "../providers/steamgriddb";
import { MEDIA_LABELS, MediaData } from "../types";
import { errMsg } from "../util";

export interface ReviewChoice {
	cover: string;
	genres: string[];
	sgdbGameId?: number;
	developer?: string;
	publisher?: string;
	status?: string;
}

interface CoverOption {
	url: string;
	thumb: string;
	label: string;
}

/**
 * The step between picking a result and writing the note:
 *  - games: match a SteamGridDB entry and pick one of its covers
 *  - any type with the genre picker on: tick the genres to keep
 */
export class ReviewModal extends Modal {
	private stopKeyboard: () => void = () => {};
	private resolve!: (c: ReviewChoice | null) => void;
	private done = false;
	private cover: string;
	private genres: Set<string>;
	private sgdbGame: SgdbGame | null = null;
	private coverGrid!: HTMLElement;
	private developers = new Set<string>();
	private publishers = new Set<string>();
	private status = "";
	private matchEl!: HTMLElement;

	constructor(
		private plugin: MediaClipperPlugin,
		private data: MediaData,
		private opts: {
			coverPicker: boolean;
			genrePicker: GenrePicker;
			companyPicker?: boolean;
			/** Status buttons: values to offer and the one selected to start with. */
			status?: { values: string[]; selected: string };
		},
	) {
		super(plugin.app);
		this.cover = data.cover;
		// prepareData already applied the picker setting: empty for "none ticked", otherwise everything.
		// With the picker off these pass through unchanged.
		this.genres = new Set(data.genres);
	}

	choose(): Promise<ReviewChoice | null> {
		return new Promise((res) => {
			this.resolve = res;
			this.open();
		});
	}

	onOpen() {
		this.stopKeyboard = keyboardAware(this);
		this.modalEl.addClass("media-clipper-review");
		const d = this.data;
		this.titleEl.setText(`${d.title}${d.year ? ` (${d.year})` : ""}`);
		const { contentEl } = this;
		contentEl.createDiv({ cls: "mc-meta", text: MEDIA_LABELS[d.mediaType] });

		if (this.opts.status) this.buildStatusSection(contentEl, this.opts.status);
		if (this.opts.coverPicker) this.buildCoverSection(contentEl);
		if (this.opts.companyPicker) {
			this.buildPicker(contentEl, "Developer", (this.data.developers as string[]) ?? [], this.developers);
			this.buildPicker(contentEl, "Publisher", (this.data.publishers as string[]) ?? [], this.publishers);
		}
		if (this.opts.genrePicker !== "off") this.buildGenreSection(contentEl);

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText("Create note")
					.setCta()
					.onClick(() => this.finish()),
			);
		this.scope.register([], "Enter", (e) => {
			if ((e.target as HTMLElement)?.tagName === "INPUT") return;
			e.preventDefault();
			this.finish();
		});
	}

	private finish() {
		this.done = true;
		const ordered = (all: unknown, picked: Set<string>) => ((all as string[]) ?? []).filter((x) => picked.has(x)).join(", ");
		this.resolve({
			cover: this.cover,
			genres: [...this.genres],
			sgdbGameId: this.sgdbGame?.id,
			...(this.opts.status ? { status: this.status } : {}),
			...(this.opts.companyPicker
				? { developer: ordered(this.data.developers, this.developers), publisher: ordered(this.data.publishers, this.publishers) }
				: {}),
		});
		this.close();
	}

	onClose() {
		this.stopKeyboard();
		if (!this.done) this.resolve(null);
		this.contentEl.empty();
	}

	// ---------- covers

	private buildCoverSection(el: HTMLElement) {
		el.createEl("h4", { text: "Cover" });
		this.matchEl = el.createDiv("mc-sgdb-match");
		const searchRow = el.createDiv("mc-sgdb-search");
		const input = searchRow.createEl("input", { type: "text", attr: { placeholder: "Search SteamGridDB for a different game…" } });
		const resultsEl = el.createDiv("mc-sgdb-results");
		input.addEventListener("keydown", async (e) => {
			if (e.key !== "Enter") return;
			e.preventDefault();
			e.stopPropagation();
			resultsEl.empty();
			resultsEl.setText("Searching…");
			try {
				const games = await this.plugin.sgdb.search(input.value);
				resultsEl.empty();
				if (!games.length) resultsEl.setText("No matches.");
				for (const g of games.slice(0, 8)) {
					const b = resultsEl.createEl("button", { cls: "mc-chip", text: `${g.name}${g.year ? ` (${g.year})` : ""}` });
					b.addEventListener("click", () => {
						resultsEl.empty();
						void this.loadGame(g);
					});
				}
			} catch (err) {
				resultsEl.setText(`SteamGridDB: ${errMsg(err)}`);
			}
		});
		this.coverGrid = el.createDiv("mc-cover-grid");
		this.coverGrid.setText("Finding covers on SteamGridDB…");
		void (async () => {
			try {
				const g = await this.plugin.sgdb.match(this.data.title, (this.data.steamAppId as string) || undefined);
				if (g) await this.loadGame(g);
				else {
					this.matchEl.setText("No SteamGridDB match found — search above, or keep the IGDB cover.");
					this.showCovers([]);
				}
			} catch (err) {
				this.matchEl.setText(`SteamGridDB: ${errMsg(err)}`);
				this.showCovers([]);
			}
		})();
	}

	private async loadGame(g: SgdbGame) {
		this.sgdbGame = g;
		this.matchEl.setText(`SteamGridDB match: ${g.name}${g.year ? ` (${g.year})` : ""}`);
		this.coverGrid.setText("Loading covers…");
		const grids = await this.plugin.sgdb.grids(g.id).catch((e) => {
			this.matchEl.setText(`SteamGridDB: ${errMsg(e)}`);
			return [] as SgdbGrid[];
		});
		if (grids.length && (this.cover === this.data.coverIgdb || !this.cover)) this.cover = grids[0].url;
		this.showCovers(grids);
	}

	private showCovers(grids: SgdbGrid[]) {
		const options: CoverOption[] = grids.slice(0, 24).map((g) => ({ url: g.url, thumb: g.thumb, label: `${g.style}${g.author ? ` · ${g.author}` : ""}` }));
		const igdb = this.data.coverIgdb as string;
		if (igdb) options.push({ url: igdb, thumb: igdb, label: "IGDB cover" });
		if (!options.some((o) => o.url === this.cover)) this.cover = options[0]?.url ?? "";
		this.coverGrid.empty();
		if (!options.length) {
			this.coverGrid.setText("No covers available.");
			return;
		}
		const tiles: HTMLElement[] = [];
		for (const o of options) {
			const tile = this.coverGrid.createDiv("mc-cover");
			tile.createEl("img", { attr: { src: o.thumb, loading: "lazy", referrerpolicy: "no-referrer" } });
			tile.createDiv({ cls: "mc-cover-label", text: o.label });
			tile.setAttr("title", o.label);
			if (o.url === this.cover) tile.addClass("is-selected");
			tile.addEventListener("click", () => {
				this.cover = o.url;
				tiles.forEach((t) => t.removeClass("is-selected"));
				tile.addClass("is-selected");
			});
			tiles.push(tile);
		}
	}

	// ---------- status

	private buildStatusSection(el: HTMLElement, s: { values: string[]; selected: string }) {
		this.status = s.selected;
		el.createEl("h4", { text: "Status" });
		const chipsEl = el.createDiv("mc-chips");
		const chips: [string, HTMLElement][] = [];
		const values = s.values.includes(s.selected) || !s.selected ? s.values : [s.selected, ...s.values];
		for (const v of values) {
			const chip = chipsEl.createEl("button", { cls: "mc-chip", text: v });
			chip.addEventListener("click", () => {
				this.status = v;
				chips.forEach(([x, c]) => c.toggleClass("is-active", x === this.status));
			});
			chips.push([v, chip]);
		}
		chips.forEach(([x, c]) => c.toggleClass("is-active", x === this.status));
	}

	// ---------- developer / publisher

	/** Chips for a list of companies; the first is ticked to start with. */
	private buildPicker(el: HTMLElement, label: string, all: string[], picked: Set<string>) {
		if (!all.length) return;
		picked.add(all[0]);
		el.createEl("h4", { text: label });
		const chipsEl = el.createDiv("mc-chips");
		for (const name of all) {
			const chip = chipsEl.createEl("button", { cls: "mc-chip", text: name });
			chip.toggleClass("is-active", picked.has(name));
			chip.addEventListener("click", () => {
				if (picked.has(name)) picked.delete(name);
				else picked.add(name);
				chip.toggleClass("is-active", picked.has(name));
			});
		}
	}

	// ---------- genres

	private buildGenreSection(el: HTMLElement) {
		const all = (this.data.allGenres as string[]) ?? [];
		const header = el.createDiv("mc-genre-header");
		header.createEl("h4", { text: "Genres" });
		const actions = header.createDiv("mc-genre-actions");
		const chipsEl = el.createDiv("mc-chips mc-genres");
		if (!all.length) {
			chipsEl.setText("No genres found.");
			return;
		}
		const chips: [string, HTMLElement][] = [];
		const refresh = () => chips.forEach(([g, c]) => c.toggleClass("is-active", this.genres.has(g)));
		for (const g of all) {
			const chip = chipsEl.createEl("button", { cls: "mc-chip", text: g });
			chip.addEventListener("click", () => {
				if (this.genres.has(g)) this.genres.delete(g);
				else this.genres.add(g);
				refresh();
			});
			chips.push([g, chip]);
		}
		actions.createEl("button", { cls: "mc-link-button", text: "All" }).addEventListener("click", () => {
			all.forEach((g) => this.genres.add(g));
			refresh();
		});
		actions.createEl("button", { cls: "mc-link-button", text: "None" }).addEventListener("click", () => {
			this.genres.clear();
			refresh();
		});
		refresh();
	}
}
