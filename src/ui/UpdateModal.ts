import { Modal, Setting, TFile } from "obsidian";
import type MediaClipperPlugin from "../main";
import { PropChange } from "../diff";
import { MEDIA_LABELS, MediaData, PROVIDER_NAMES } from "../types";

export const KIND_LABELS: Record<PropChange["kind"], string> = {
	add: "new",
	fill: "empty → filled",
	merge: "add items",
	change: "different",
};

/** Shows proposed frontmatter changes with checkboxes. */
export class UpdateModal extends Modal {
	private resolve!: (c: PropChange[] | null) => void;
	private done = false;

	constructor(plugin: MediaClipperPlugin, private file: TFile, private data: MediaData, private changes: PropChange[]) {
		super(plugin.app);
	}

	choose(): Promise<PropChange[] | null> {
		return new Promise((res) => {
			this.resolve = res;
			this.open();
		});
	}

	onOpen() {
		this.modalEl.addClass("media-clipper-update");
		this.titleEl.setText(`Update "${this.file.basename}"`);
		const { contentEl } = this;
		const d = this.data;
		contentEl.createDiv({
			cls: "mc-meta",
			text: `Matched ${MEDIA_LABELS[d.mediaType]} on ${PROVIDER_NAMES[d.provider]}: ${d.title}${d.year ? ` (${d.year})` : ""}`,
		});
		contentEl.createEl("p", {
			cls: "setting-item-description",
			text: "Empty and missing properties are ticked. Properties where your note already has a different value are not — tick them to overwrite.",
		});

		const table = contentEl.createDiv("mc-changes");
		for (const c of this.changes) {
			const row = table.createEl("label", { cls: `mc-change mc-change-${c.kind}` });
			const box = row.createEl("input", { type: "checkbox" });
			box.checked = c.checked;
			box.addEventListener("change", () => (c.checked = box.checked));
			const body = row.createDiv("mc-change-body");
			const head = body.createDiv("mc-change-head");
			head.createSpan({ cls: "mc-change-key", text: c.key });
			head.createSpan({ cls: "mc-change-kind", text: KIND_LABELS[c.kind] });
			if (c.kind === "change" || c.kind === "merge") body.createDiv({ cls: "mc-change-old", text: showValue(c.oldValue) });
			body.createDiv({ cls: "mc-change-new", text: showValue(c.newValue) });
		}

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText("Update")
					.setCta()
					.onClick(() => {
						this.done = true;
						this.resolve(this.changes.filter((c) => c.checked));
						this.close();
					}),
			);
	}

	onClose() {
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
