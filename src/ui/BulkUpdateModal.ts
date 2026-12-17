import { Modal, Notice, Setting, setIcon } from "obsidian";
import type MediaClipperPlugin from "../main";
import { applyBulk, BulkItem, collectNotes, scanNotes } from "../bulk";
import { MEDIA_LABELS, MediaType, PROVIDER_NAMES } from "../types";
import { FolderSuggest } from "./FolderSuggest";
import { KIND_LABELS, showValue } from "./UpdateModal";

/**
 * Bulk update in three steps:
 *  1. choose a folder and media types
 *  2. scan: look every note up and work out what would change (nothing is written)
 *  3. review: tick notes / properties, then apply
 */
export class BulkUpdateModal extends Modal {
	private folder: string;
	private recursive = true;
	private types: Set<MediaType>;
	private includeDiffs = false;
	private items: BulkItem[] = [];
	private cancelled = false;

	constructor(private plugin: MediaClipperPlugin, folder?: string) {
		super(plugin.app);
		this.folder = folder ?? plugin.settings.defaultFolder;
		this.types = new Set(plugin.enabledTypes());
	}

	onOpen() {
		this.modalEl.addClass("media-clipper-bulk");
		this.showSetup();
	}

	onClose() {
		this.cancelled = true;
		this.contentEl.empty();
	}

	// ---------- 1. setup

	private showSetup() {
		const { contentEl } = this;
		contentEl.empty();
		this.titleEl.setText("Bulk update metadata");
		contentEl.createEl("p", {
			cls: "setting-item-description",
			text: "Finds notes with a TMDB / AniList / IGDB / Goodreads link, looks each one up, and shows what would change. Nothing is written until you review the list and press Apply.",
		});

		const countEl = createDiv();
		const refreshCount = () => {
			const { items, withoutSource } = collectNotes(this.plugin, this.folder, this.recursive, this.types);
			countEl.setText(
				`${items.length} note${items.length === 1 ? "" : "s"} with a source link` +
					(withoutSource ? ` · ${withoutSource} other notes without one (skipped — use "Update metadata of current note" to match those)` : ""),
			);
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
		const typeSetting = new Setting(contentEl).setName("Media types");
		const chips = typeSetting.controlEl.createDiv("mc-chips");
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
		new Setting(contentEl)
			.setName("Also show values that differ")
			.setDesc("Off: only fill empty or missing properties. On: also list properties where your note has a different value (left unticked).")
			.addToggle((t) => t.setValue(this.includeDiffs).onChange((v) => (this.includeDiffs = v)));

		contentEl.appendChild(countEl);
		countEl.addClass("mc-bulk-count");
		refreshCount();

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText("Scan")
					.setCta()
					.onClick(() => void this.runScan()),
			);
	}

	// ---------- 2. scan

	private async runScan() {
		const { items } = collectNotes(this.plugin, this.folder, this.recursive, this.types);
		if (!items.length) {
			new Notice("No notes with a supported source link there.");
			return;
		}
		this.items = items;
		this.cancelled = false;
		const { contentEl } = this;
		contentEl.empty();
		this.titleEl.setText("Scanning…");
		const status = contentEl.createDiv({ cls: "mc-bulk-status", text: `Looking up ${items.length} notes…` });
		const bar = contentEl.createEl("progress", { cls: "mc-progress", attr: { max: String(items.length), value: "0" } });
		const sources = [...new Set(items.map((i) => PROVIDER_NAMES[i.result.provider]))].join(", ");
		contentEl.createDiv({
			cls: "setting-item-description",
			text: `Sources: ${sources}. Nothing is changed yet. Goodreads goes slowly on purpose (its bot protection).`,
		});
		new Setting(contentEl).addButton((b) =>
			b.setButtonText("Stop and review what's done").onClick(() => {
				this.cancelled = true;
				b.setDisabled(true);
			}),
		);

		const started = Date.now();
		await scanNotes(this.plugin, items, {
			includeDiffs: this.includeDiffs,
			cancelled: () => this.cancelled,
			onProgress: (done, total) => {
				bar.value = done;
				const secs = Math.round((Date.now() - started) / 1000);
				status.setText(`Checked ${done} of ${total} notes · ${secs}s`);
			},
		});
		if (!this.contentEl.isConnected) return;
		this.showResults();
	}

	// ---------- 3. review

	private showResults() {
		const { contentEl } = this;
		contentEl.empty();
		const scanned = this.items.filter((i) => i.scanned);
		const withChanges = scanned.filter((i) => i.changes.length);
		const errors = scanned.filter((i) => i.error);
		const upToDate = scanned.length - withChanges.length - errors.length;
		this.titleEl.setText(`Review: ${withChanges.length} note${withChanges.length === 1 ? "" : "s"} to update`);

		const summary = contentEl.createDiv("mc-bulk-summary");
		summary.setText(
			`Checked ${scanned.length}${scanned.length < this.items.length ? ` of ${this.items.length} (stopped early)` : ""} · ` +
				`${withChanges.length} with updates · ${upToDate} already up to date · ${errors.length} problems`,
		);

		// Per-property overview with bulk toggles.
		const byKey = new Map<string, number>();
		for (const it of withChanges) for (const c of it.changes) byKey.set(c.key, (byKey.get(c.key) ?? 0) + 1);
		if (byKey.size) {
			const keysEl = contentEl.createDiv("mc-bulk-keys");
			keysEl.createSpan({ cls: "mc-bulk-keys-label", text: "Properties:" });
			for (const [key, n] of [...byKey.entries()].sort((a, b) => b[1] - a[1])) {
				const chip = keysEl.createEl("button", { cls: "mc-chip is-active", text: `${key} (${n})` });
				chip.setAttr("title", "Tick / untick this property in every note");
				chip.addEventListener("click", () => {
					const on = !chip.hasClass("is-active");
					chip.toggleClass("is-active", on);
					for (const it of withChanges) for (const c of it.changes) if (c.key === key) c.checked = on;
					renderList();
				});
			}
		}

		const tools = contentEl.createDiv("mc-bulk-tools");
		const selectAll = tools.createEl("button", { cls: "mc-link-button", text: "Select all notes" });
		const selectNone = tools.createEl("button", { cls: "mc-link-button", text: "Select none" });
		const listEl = contentEl.createDiv("mc-bulk-list");
		const footer = new Setting(contentEl);
		let applyBtn: HTMLButtonElement;

		const countChecked = () => withChanges.filter((i) => i.checked && i.changes.some((c) => c.checked)).length;
		const refreshApply = () => {
			const n = countChecked();
			applyBtn.setText(`Apply to ${n} note${n === 1 ? "" : "s"}`);
			applyBtn.disabled = n === 0;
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
				// Build the property rows only when opened (keeps big lists fast).
				det.addEventListener(
					"toggle",
					() => {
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
					},
				);
			}
			if (!withChanges.length) listEl.createDiv({ cls: "mc-bulk-empty", text: "Nothing to update 🎉" });
			if (applyBtn) refreshApply();
		};

		if (errors.length) {
			const det = contentEl.createEl("details", { cls: "mc-bulk-errors" });
			const s = det.createEl("summary");
			setIcon(s.createSpan(), "alert-triangle");
			s.createSpan({ text: ` ${errors.length} note${errors.length === 1 ? "" : "s"} couldn't be checked` });
			for (const it of errors) det.createDiv({ cls: "mc-bulk-error", text: `${it.file.basename} — ${it.error}` });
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
			.addButton((b) => b.setButtonText("Back").onClick(() => this.showSetup()))
			.addButton((b) => {
				applyBtn = b.buttonEl;
				b.setCta().onClick(() => void this.runApply());
			});
		renderList();
	}

	// ---------- 4. apply

	private async runApply() {
		const { contentEl } = this;
		contentEl.empty();
		this.titleEl.setText("Updating notes…");
		const status = contentEl.createDiv({ cls: "mc-bulk-status" });
		const bar = contentEl.createEl("progress", { cls: "mc-progress" });
		const res = await applyBulk(this.plugin, this.items, (done, total) => {
			bar.max = total;
			bar.value = done;
			status.setText(`Updated ${done} of ${total}`);
		});
		new Notice(`Media Clipper: updated ${res.props} properties in ${res.notes} notes.${res.failed.length ? ` ${res.failed.length} failed (see console).` : ""}`, 8000);
		if (res.failed.length) console.warn("[media-clipper] bulk update failures", res.failed);
		this.close();
	}
}
