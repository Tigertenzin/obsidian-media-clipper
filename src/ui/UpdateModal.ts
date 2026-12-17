import { Modal, Setting, TFile } from "obsidian";
import type MediaClipperPlugin from "../main";
import { keyboardAware } from "./keyboard";
import { PropChange } from "../diff";
import { MEDIA_LABELS, MediaData, PROVIDER_NAMES } from "../types";
import type { Unchanged } from "../update";

export const KIND_LABELS: Record<PropChange["kind"], string> = {
	add: "new",
	fill: "empty → filled",
	merge: "add items",
	change: "different",
};

/**
 * Single-note update: what was matched, the proposed changes (with checkboxes),
 * and every property that already matches — shown even when there's nothing to change.
 * Resolves with the ticked changes, "search" to pick a different match, or null.
 */
export class UpdateModal extends Modal {
	private stopKeyboard: () => void = () => {};
	private resolve!: (c: PropChange[] | "search" | null) => void;
	private done = false;

	constructor(
		plugin: MediaClipperPlugin,
		private file: TFile,
		private data: MediaData,
		private changes: PropChange[],
		private unchanged: Unchanged[],
	) {
		super(plugin.app);
	}

	choose(): Promise<PropChange[] | "search" | null> {
		return new Promise((res) => {
			this.resolve = res;
			this.open();
		});
	}

	private finish(v: PropChange[] | "search" | null) {
		this.done = true;
		this.resolve(v);
		this.close();
	}

	onOpen() {
		this.stopKeyboard = keyboardAware(this);
		this.modalEl.addClass("media-clipper-update");
		this.titleEl.setText(`Update "${this.file.basename}"`);
		const { contentEl } = this;
		const d = this.data;

		const head = contentEl.createDiv("mc-update-match");
		if (d.cover) head.createEl("img", { cls: "mc-update-cover", attr: { src: d.cover, referrerpolicy: "no-referrer" } });
		const info = head.createDiv();
		info.createDiv({ cls: "mc-title", text: `${d.title}${d.year ? ` (${d.year})` : ""}` });
		info.createDiv({ cls: "mc-meta", text: `${MEDIA_LABELS[d.mediaType]} · ${PROVIDER_NAMES[d.provider]}` });
		info.createEl("a", { cls: "mc-update-link", text: d.url, href: d.url });

		if (this.changes.length) {
			contentEl.createEl("h4", { text: `Changes (${this.changes.length})` });
			contentEl.createEl("p", {
				cls: "setting-item-description",
				text: "New and empty properties are ticked. Where your note already has a different value it isn't — tick it to overwrite.",
			});
			const table = contentEl.createDiv("mc-changes");
			for (const c of this.changes) {
				const row = table.createEl("label", { cls: `mc-change mc-change-${c.kind}` });
				const box = row.createEl("input", { type: "checkbox" });
				box.checked = c.checked;
				box.addEventListener("change", () => (c.checked = box.checked));
				const body = row.createDiv("mc-change-body");
				const h = body.createDiv("mc-change-head");
				h.createSpan({ cls: "mc-change-key", text: c.key });
				h.createSpan({ cls: "mc-change-kind", text: KIND_LABELS[c.kind] });
				if (c.kind === "change" || c.kind === "merge")
					body.createDiv({ cls: `mc-change-old${c.section ? " mc-change-section" : ""}`, text: c.section ? String(c.oldValue) : showValue(c.oldValue) });
				body.createDiv({ cls: `mc-change-new${c.section ? " mc-change-section" : ""}`, text: c.section ? String(c.newValue) : showValue(c.newValue) });
			}
		} else {
			contentEl.createDiv({ cls: "mc-update-same", text: "✓ Everything already matches the source." });
		}

		if (this.unchanged.length) {
			const det = contentEl.createEl("details", { cls: "mc-unchanged" });
			det.open = !this.changes.length;
			det.createEl("summary", { text: `Already the same (${this.unchanged.length})` });
			const list = det.createDiv("mc-unchanged-list");
			for (const u of this.unchanged) {
				list.createSpan({ cls: "mc-change-key", text: u.key });
				list.createSpan({ cls: "mc-unchanged-value", text: showValue(u.value) });
			}
		}

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Wrong match? Search…").onClick(() => this.finish("search")))
			.addButton((b) => b.setButtonText(this.changes.length ? "Cancel" : "Close").onClick(() => this.close()))
			.addButton((b) => {
				b.setButtonText("Update")
					.setCta()
					.onClick(() => this.finish(this.changes.filter((c) => c.checked)));
				if (!this.changes.length) b.setDisabled(true);
			});
	}

	onClose() {
		this.stopKeyboard();
		if (!this.done) this.resolve(null);
		this.contentEl.empty();
	}
}

export function showValue(v: unknown): string {
	if (v == null || v === "") return "(empty)";
	if (Array.isArray(v)) return v.join(", ") || "(empty)";
	const s = String(v);
	return s.length > 140 ? s.slice(0, 140) + "…" : s;
}
