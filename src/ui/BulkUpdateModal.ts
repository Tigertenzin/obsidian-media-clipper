import { Modal, Notice, Platform, Setting, setIcon } from "obsidian";
import type MediaClipperPlugin from "../main";
import { keyboardAware } from "./keyboard";
import { applyBulk, BulkItem, collectNotes, collectUnlinked, finishItem, matchNotes, scanNotes } from "../bulk";
import { Confidence } from "../match";
import { MEDIA_LABELS, MediaType, PROVIDER_NAMES, SearchResult } from "../types";
import { errMsg } from "../util";
import { FolderSuggest } from "./FolderSuggest";
import { SearchModal } from "./SearchModal";
import { KIND_LABELS, showValue } from "./UpdateModal";

export type BulkMode = "link" | "search";

const CONFIDENCE_LABELS: Record<Confidence, string> = {
	exact: "exact",
	high: "sure",
	medium: "probably",
	low: "unsure",
	none: "no match",
};

type Phase = "setup" | "scanning" | "review" | "applying" | "done";

/**
 * Bulk update in steps: choose → scan (nothing written) → review → apply.
 * The scan keeps going when the window is closed ("run in background"): progress shows in the
 * status bar (desktop), a notice says when it's done, and the window can be reopened any time
 * (status bar, notice, or the "Show bulk run" command) to watch, stop, or review.
 *  - "link":   notes whose source link is TMDB / AniList / IGDB / Goodreads
 *  - "search": notes without such a link, matched by name + tags; the new link replaces the old one
 */
export class BulkUpdateModal extends Modal {
	private stopKeyboard: () => void = () => {};
	private folder: string;
	private recursive = true;
	private types: Set<MediaType>;
	private includeDiffs = false;
	private autoTick: Confidence;
	private items: BulkItem[] = [];
	private cancelled = false;
	private phase: Phase = "setup";
	private shown = false;
	private started = 0;
	private progress: { done: number; total: number; label?: string } = { done: 0, total: 0 };
	private pauseMsg: string | null = null;
	private doneNotice?: Notice;
	private tick = 0;
	/** Progress elements while the scan / apply screen is showing. */
	private view?: { status: HTMLElement; bar: HTMLProgressElement; notice?: HTMLElement };

	constructor(private plugin: MediaClipperPlugin, private mode: BulkMode = "link", folder?: string) {
		super(plugin.app);
		this.folder = folder ?? plugin.settings.defaultFolder;
		this.types = new Set(plugin.enabledTypes());
		this.autoTick = plugin.settings.matchAutoTick;
	}

	/** Scanning or writing: a new bulk run shouldn't start meanwhile. */
	get busy(): boolean {
		return this.phase === "scanning" || this.phase === "applying";
	}

	cancel() {
		this.cancelled = true;
	}

	onOpen() {
		this.shown = true;
		this.doneNotice?.hide();
		this.doneNotice = undefined;
		this.stopKeyboard = keyboardAware(this);
		this.modalEl.addClass("media-clipper-bulk");
		if (this.phase === "scanning") this.renderScan();
		else if (this.phase === "review") this.showResults();
		else if (this.phase === "applying") this.renderApply();
		else this.showSetup();
	}

	onClose() {
		this.shown = false;
		this.stopKeyboard();
		this.view = undefined;
		this.contentEl.empty();
		const reopen = Platform.isMobile ? `the "Show bulk run" command` : `the status bar or the "Show bulk run" command`;
		if (this.phase === "scanning") {
			new Notice(`Media Clipper: the bulk run continues in the background. You'll get a notice when it's done; reopen it any time with ${reopen}.`, 8000);
		} else if (this.phase === "review") {
			new Notice(`Media Clipper: results kept. Reopen them with the "Show bulk run" command (until you start a new bulk run).`, 6000);
		} else if (this.phase === "setup" && this.plugin.bulkRun === this) {
			this.plugin.bulkRun = null;
		}
	}

	private collect() {
		return this.mode === "link"
			? collectNotes(this.plugin, this.folder, this.recursive, this.types).items
			: collectUnlinked(this.plugin, this.folder, this.recursive, this.types).items;
	}

	// ---------- 1. setup

	private showSetup() {
		const { contentEl } = this;
		contentEl.empty();
		const search = this.mode === "search";
		this.titleEl.setText(search ? "Bulk match by search" : "Bulk update metadata");
		contentEl.createEl("p", {
			cls: "setting-item-description",
			text: search
				? "For notes without a TMDB / AniList / IGDB / Goodreads link. The media type comes from each note's tags (Settings → Matching), and the search uses its file name. Steam and RAWG links are matched to IGDB exactly. You review every match before anything is written; the new link replaces the old source."
				: "Finds notes with a TMDB / AniList / IGDB / Goodreads link, looks each one up, and shows what would change. Nothing is written until you review the list and press Apply.",
		});

		const countEl = createDiv("mc-bulk-count");
		const refreshCount = () => {
			if (search) {
				const { items, linked } = collectUnlinked(this.plugin, this.folder, this.recursive, this.types);
				countEl.setText(
					`${items.length} tagged note${items.length === 1 ? "" : "s"} without a usable link` +
						(linked ? ` · ${linked} already linked (use "Bulk update metadata" for those)` : ""),
				);
			} else {
				const { items, withoutSource } = collectNotes(this.plugin, this.folder, this.recursive, this.types);
				countEl.setText(
					`${items.length} note${items.length === 1 ? "" : "s"} with a source link` +
						(withoutSource ? ` · ${withoutSource} tagged notes without one (use "Bulk match by search" for those)` : ""),
				);
			}
		};

		new Setting(contentEl).setName("Folder").addText((t) => {
			new FolderSuggest(this.app, t.inputEl);
			t.setPlaceholder("whole vault")
				.setValue(this.folder)
				.onChange((v) => {
					this.folder = v.trim();
					refreshCount();
				});
		});
		new Setting(contentEl).setName("Include subfolders").addToggle((t) =>
			t.setValue(this.recursive).onChange((v) => {
				this.recursive = v;
				refreshCount();
			}),
		);
		const chips = new Setting(contentEl).setName("Media types").controlEl.createDiv("mc-chips");
		for (const type of this.plugin.enabledTypes()) {
			const chip = chips.createEl("button", { cls: "mc-chip", text: MEDIA_LABELS[type] });
			chip.toggleClass("is-active", this.types.has(type));
			chip.addEventListener("click", () => {
				if (this.types.has(type)) this.types.delete(type);
				else this.types.add(type);
				chip.toggleClass("is-active", this.types.has(type));
				refreshCount();
			});
		}
		if (search) {
			new Setting(contentEl)
				.setName("Tick matches automatically")
				.setDesc("Matches below this stay unticked for you to check.")
				.addDropdown((d) =>
					d
						.addOptions({ high: "Exact and sure matches", medium: "Also probable matches" })
						.setValue(this.autoTick === "medium" ? "medium" : "high")
						.onChange((v) => (this.autoTick = v as Confidence)),
				);
		}
		new Setting(contentEl)
			.setName("Also show values that differ")
			.setDesc("Off: only fill empty or missing properties (plus the source link). On: also list properties where your note has a different value (left unticked).")
			.addToggle((t) => t.setValue(this.includeDiffs).onChange((v) => (this.includeDiffs = v)));

		contentEl.appendChild(countEl);
		refreshCount();

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText(search ? "Find matches" : "Scan")
					.setCta()
					.onClick(() => void this.runScan()),
			);
	}

	// ---------- 2. scan

	private async runScan() {
		const items = this.collect();
		if (!items.length) {
			new Notice("No notes to check there.");
			return;
		}
		if (this.plugin.bulkRun && this.plugin.bulkRun !== this && this.plugin.bulkRun.busy) {
			new Notice("Another bulk run is still going. Stop it first.");
			return;
		}
		this.plugin.bulkRun = this;
		this.items = items;
		this.cancelled = false;
		this.phase = "scanning";
		this.started = Date.now();
		this.progress = { done: 0, total: items.length };
		this.pauseMsg = null;
		this.renderScan();

		const onProgress = (done: number, total: number, label?: string) => {
			this.progress = { done, total, label };
			this.paintProgress();
		};
		const onNotice = (msg: string | null) => {
			this.pauseMsg = msg;
			this.paintProgress();
		};
		const opts = { includeDiffs: this.includeDiffs, cancelled: () => this.cancelled, onProgress, onNotice };
		try {
			if (this.mode === "search") await matchNotes(this.plugin, items, { ...opts, autoTick: this.autoTick });
			else await scanNotes(this.plugin, items, opts);
		} catch (e) {
			console.error("[media-clipper] bulk run failed", e);
			new Notice(`Media Clipper: the bulk run stopped with an error: ${errMsg(e)}`);
		}
		this.phase = "review";
		this.plugin.setBulkStatus(null);
		if (this.shown) {
			this.showResults();
			return;
		}
		// Running in the background: say it's done; clicking the notice opens the review.
		const n = this.items.filter((i) => i.scanned && i.changes.length).length;
		const what = this.mode === "search" ? "Bulk match by search" : "Bulk update scan";
		const msg = createFragment((f) => {
			f.appendText(`Media Clipper: ${what} finished${this.cancelled ? " (stopped early)" : ""}: ${n} note${n === 1 ? "" : "s"} to update. `);
			f.createEl("u", { text: Platform.isMobile ? "Tap to review." : "Click to review." });
		});
		this.doneNotice = new Notice(msg, 0);
		// In newer Obsidian noticeEl is the message inside the notice box; listen on the whole box.
		const box = this.doneNotice.noticeEl.closest(".notice") ?? this.doneNotice.noticeEl;
		box.addEventListener("click", () => {
			if (this.phase === "review") this.open();
		});
	}

	private renderScan() {
		const { contentEl } = this;
		contentEl.empty();
		this.titleEl.setText(this.mode === "search" ? "Finding matches…" : "Scanning…");
		const status = contentEl.createDiv({ cls: "mc-bulk-status" });
		const bar = contentEl.createEl("progress", { cls: "mc-progress" });
		const notice = contentEl.createDiv({ cls: "mc-bulk-notice" });
		this.view = { status, bar, notice };
		const sources = [...new Set(this.items.map((i) => PROVIDER_NAMES[i.result.provider]))].join(", ");
		contentEl.createDiv({
			cls: "setting-item-description",
			text: `Sources: ${sources}. Nothing is changed yet. AniList and Goodreads go slowly on purpose (rate limits / bot protection): Goodreads takes about 4 seconds per book, and pauses if it starts blocking.`,
		});
		contentEl.createDiv({
			cls: "setting-item-description",
			text: "You can keep using Obsidian meanwhile: run it in the background and you'll get a notice when it's done.",
		});
		new Setting(contentEl)
			.addButton((b) =>
				b
					.setButtonText(this.cancelled ? "Stopping…" : "Stop & review")
					.setDisabled(this.cancelled)
					.onClick(() => {
						this.cancelled = true;
						b.setButtonText("Stopping…").setDisabled(true);
					}),
			)
			.addButton((b) => b.setButtonText("Run in background").setCta().onClick(() => this.close()));
		this.paintProgress();
		// Keep the elapsed time moving between progress steps (Goodreads can be slow).
		window.clearInterval(this.tick);
		this.tick = window.setInterval(() => {
			if (!this.view || this.phase !== "scanning") window.clearInterval(this.tick);
			else this.paintProgress();
		}, 1000);
	}

	private paintProgress() {
		const { done, total, label } = this.progress;
		const secs = Math.round((Date.now() - this.started) / 1000);
		const elapsed = secs >= 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`;
		if (this.view) {
			this.view.bar.max = Math.max(total, 1);
			this.view.bar.value = done;
			this.view.status.setText(`${label ?? "Checked"}: ${done} of ${total} · ${elapsed}`);
			this.view.notice?.setText(this.pauseMsg ?? "");
			this.view.notice?.toggle(!!this.pauseMsg);
		}
		if (this.phase === "scanning") {
			this.plugin.setBulkStatus(`Media Clipper: ${label ?? "checked"} ${done}/${total}${this.pauseMsg ? " (paused for Goodreads)" : ""}`);
		}
	}

	// ---------- 3. review

	private showResults() {
		const { contentEl } = this;
		contentEl.empty();
		const search = this.mode === "search";
		const scanned = this.items.filter((i) => i.scanned);
		const withChanges = scanned.filter((i) => i.changes.length);
		const problems = scanned.filter((i) => i.error);
		const upToDate = scanned.length - withChanges.length - problems.length;
		this.titleEl.setText(`Review: ${withChanges.length} note${withChanges.length === 1 ? "" : "s"} to update`);

		const summary = contentEl.createDiv("mc-bulk-summary");
		summary.setText(
			`Checked ${scanned.length}${scanned.length < this.items.length ? ` of ${this.items.length} (stopped early)` : ""} · ` +
				`${withChanges.length} with updates · ${upToDate} already up to date · ${problems.length} ${search ? "without a match" : "problems"}`,
		);

		// Per-property overview with bulk toggles.
		const byKey = new Map<string, number>();
		for (const it of withChanges) for (const c of it.changes) byKey.set(c.key, (byKey.get(c.key) ?? 0) + 1);
		if (byKey.size) {
			const keysEl = contentEl.createDiv("mc-bulk-keys");
			keysEl.createSpan({ cls: "mc-bulk-keys-label", text: "Properties:" });
			for (const [key, n] of [...byKey.entries()].sort((a, b) => b[1] - a[1])) {
				const on = withChanges.some((it) => it.changes.some((c) => c.key === key && c.checked));
				const chip = keysEl.createEl("button", { cls: "mc-chip", text: `${key} (${n})` });
				chip.toggleClass("is-active", on);
				chip.setAttr("title", "Tick / untick this property in every note");
				chip.addEventListener("click", () => {
					const next = !chip.hasClass("is-active");
					chip.toggleClass("is-active", next);
					for (const it of withChanges) for (const c of it.changes) if (c.key === key) c.checked = next;
					renderList();
				});
			}
		}

		const tools = contentEl.createDiv("mc-bulk-tools");
		const selectAll = tools.createEl("button", { cls: "mc-link-button", text: "Select all notes" });
		const selectNone = tools.createEl("button", { cls: "mc-link-button", text: "Select none" });
		if (search) {
			const selectSure = tools.createEl("button", { cls: "mc-link-button", text: "Select only exact & sure" });
			selectSure.addEventListener("click", () => {
				withChanges.forEach((i) => (i.checked = i.match?.confidence === "exact" || i.match?.confidence === "high"));
				renderList();
			});
		}
		const listEl = contentEl.createDiv("mc-bulk-list");
		const problemsEl = contentEl.createDiv();
		const footer = new Setting(contentEl);
		let applyBtn: HTMLButtonElement | undefined;

		const refreshApply = () => {
			if (!applyBtn) return;
			const n = withChanges.filter((i) => i.checked && i.changes.some((c) => c.checked)).length;
			applyBtn.setText(`Apply to ${n} note${n === 1 ? "" : "s"}`);
			applyBtn.disabled = n === 0;
		};

		/** Re-match one note by hand. */
		const pickMatch = (it: BulkItem) => {
			const type = it.match?.type ?? it.result.mediaType;
			new SearchModal(
				this.plugin,
				type,
				async (r: SearchResult) => {
					const notice = new Notice("Fetching…", 0);
					try {
						const data = await this.plugin.providers[r.provider].details(r);
						it.result = r;
						if (it.match) {
							it.match.confidence = "exact";
							it.match.why = "picked by you";
						}
						await finishItem(this.plugin, it, data, { includeDiffs: this.includeDiffs, replaceSource: true });
						it.checked = it.changes.length > 0;
					} catch (e) {
						new Notice(`Couldn't load it: ${errMsg(e)}`);
					}
					notice.hide();
					this.showResults();
				},
				{ initialQuery: it.match?.hints.query ?? it.file.basename, title: `Find "${it.file.basename}"` },
			).open();
		};

		const renderList = () => {
			listEl.empty();
			for (const it of withChanges) {
				const det = listEl.createEl("details", { cls: "mc-bulk-item" });
				const sum = det.createEl("summary");
				const box = sum.createEl("input", { type: "checkbox" });
				box.checked = it.checked;
				box.addEventListener("click", (e) => e.stopPropagation());
				box.addEventListener("change", () => {
					it.checked = box.checked;
					refreshApply();
				});
				sum.createSpan({ cls: "mc-bulk-name", text: it.file.basename });
				const ticked = it.changes.filter((c) => c.checked).length;
				sum.createSpan({
					cls: "mc-bulk-meta",
					text: `${MEDIA_LABELS[it.result.mediaType]} · ${ticked}/${it.changes.length} · ${it.changes.map((c) => c.key).join(", ")}`,
				});
				if (search && it.match && it.data) {
					const m = sum.createDiv("mc-bulk-match");
					m.createSpan({ cls: `mc-conf mc-conf-${it.match.confidence}`, text: CONFIDENCE_LABELS[it.match.confidence] });
					m.createSpan({ text: `→ ${it.data.title}${it.data.year ? ` (${it.data.year})` : ""} · ${PROVIDER_NAMES[it.data.provider]}` });
					m.createSpan({ cls: "mc-bulk-why", text: it.match.why });
					const change = m.createEl("button", { cls: "mc-link-button", text: "Change…" });
					change.addEventListener("click", (e) => {
						e.preventDefault();
						e.stopPropagation();
						pickMatch(it);
					});
				}
				// Build the property rows only when opened (keeps big lists fast).
				det.addEventListener("toggle", () => {
					if (!det.open || det.dataset.built) return;
					det.dataset.built = "1";
					const body = det.createDiv("mc-changes");
					for (const c of it.changes) {
						const row = body.createEl("label", { cls: `mc-change mc-change-${c.kind}` });
						const cb = row.createEl("input", { type: "checkbox" });
						cb.checked = c.checked;
						cb.addEventListener("change", () => {
							c.checked = cb.checked;
							refreshApply();
						});
						const b = row.createDiv("mc-change-body");
						const head = b.createDiv("mc-change-head");
						head.createSpan({ cls: "mc-change-key", text: c.key });
						head.createSpan({ cls: "mc-change-kind", text: KIND_LABELS[c.kind] });
						if (c.kind === "change" || c.kind === "merge") b.createDiv({ cls: "mc-change-old", text: showValue(c.oldValue) });
						b.createDiv({ cls: "mc-change-new", text: showValue(c.newValue) });
					}
				});
			}
			if (!withChanges.length) listEl.createDiv({ cls: "mc-bulk-empty", text: "Nothing to update 🎉" });
			refreshApply();
		};

		if (problems.length) {
			const det = problemsEl.createEl("details", { cls: "mc-bulk-errors" });
			det.open = search;
			const s = det.createEl("summary");
			setIcon(s.createSpan(), "alert-triangle");
			s.createSpan({ text: ` ${problems.length} note${problems.length === 1 ? "" : "s"} ${search ? "without a match" : "couldn't be checked"}` });
			for (const it of problems) {
				const row = det.createDiv("mc-bulk-error");
				row.createSpan({ text: `${it.file.basename} — ${it.error}` });
				if (search) {
					const b = row.createEl("button", { cls: "mc-link-button", text: "Search…" });
					b.addEventListener("click", () => pickMatch(it));
				}
			}
		}

		selectAll.addEventListener("click", () => {
			withChanges.forEach((i) => (i.checked = true));
			renderList();
		});
		selectNone.addEventListener("click", () => {
			withChanges.forEach((i) => (i.checked = false));
			renderList();
		});

		footer
			.addButton((b) =>
				b.setButtonText("Back").onClick(() => {
					this.phase = "setup";
					this.showSetup();
				}),
			)
			.addButton((b) => {
				applyBtn = b.buttonEl;
				b.setCta().onClick(() => void this.runApply());
			});
		renderList();
	}

	// ---------- 4. apply

	private async runApply() {
		this.phase = "applying";
		this.started = Date.now();
		this.progress = { done: 0, total: 0, label: "Updated" };
		this.renderApply();
		const res = await applyBulk(this.plugin, this.items, (done, total) => {
			this.progress = { done, total, label: "Updated" };
			this.paintProgress();
		});
		new Notice(
			`Media Clipper: updated ${res.props} properties in ${res.notes} notes.${res.failed.length ? ` ${res.failed.length} failed (see console).` : ""}`,
			8000,
		);
		if (res.failed.length) console.warn("[media-clipper] bulk update failures", res.failed);
		this.phase = "done";
		if (this.plugin.bulkRun === this) this.plugin.bulkRun = null;
		if (this.shown) this.close();
	}

	private renderApply() {
		const { contentEl } = this;
		contentEl.empty();
		this.titleEl.setText("Updating notes…");
		const status = contentEl.createDiv({ cls: "mc-bulk-status" });
		const bar = contentEl.createEl("progress", { cls: "mc-progress" });
		this.view = { status, bar };
		this.paintProgress();
	}
}
