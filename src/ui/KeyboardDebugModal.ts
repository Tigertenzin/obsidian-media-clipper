import { Modal } from "obsidian";

/** Shows what the phone reports about the on-screen keyboard (for fixing keyboard layout issues). */
export class KeyboardDebugModal extends Modal {
	private stop: () => void = () => {};

	onOpen() {
		this.titleEl.setText("Keyboard diagnostics");
		const { contentEl } = this;
		contentEl.createEl("p", { text: "Tap the box below so the keyboard opens, then take a screenshot of this window." });
		const input = contentEl.createEl("input", { type: "text", attr: { placeholder: "Tap here" } });
		input.style.width = "100%";
		const out = contentEl.createEl("pre", { cls: "mc-kb-debug" });
		const seen: string[] = [];
		const render = () => {
			const vv = window.visualViewport;
			const cssKb = getComputedStyle(document.documentElement).getPropertyValue("--keyboard-height").trim();
			const r = this.modalEl.getBoundingClientRect();
			out.setText(
				[
					`innerHeight: ${window.innerHeight}`,
					`visualViewport: ${vv ? `${Math.round(vv.height)} (top ${Math.round(vv.offsetTop)})` : "none"}`,
					`--keyboard-height: ${cssKb || "(not set)"}`,
					`modal: top ${Math.round(r.top)}, bottom ${Math.round(r.bottom)}`,
					`body: ${Array.from(document.body.classList).filter((c) => /mobile|phone|tablet|ios|android|keyboard/.test(c)).join(" ")}`,
					`events: ${seen.slice(-6).join(", ") || "(none yet)"}`,
				].join("\n"),
			);
		};
		const events = ["keyboardWillShow", "keyboardDidShow", "keyboardWillHide", "keyboardDidHide", "resize"];
		const on = (e: Event) => {
			seen.push(e.type);
			render();
		};
		for (const e of events) window.addEventListener(e, on);
		window.visualViewport?.addEventListener("resize", on);
		const timer = window.setInterval(render, 300);
		render();
		this.stop = () => {
			for (const e of events) window.removeEventListener(e, on);
			window.visualViewport?.removeEventListener("resize", on);
			window.clearInterval(timer);
		};
	}

	onClose() {
		this.stop();
		this.contentEl.empty();
	}
}
