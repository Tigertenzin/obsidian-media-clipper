import { Modal } from "obsidian";

/**
 * On phones the on-screen keyboard covers the bottom of the screen, but a centered
 * modal doesn't know that. While the keyboard is up, the modal is moved to the top
 * and limited to the space above it.
 *
 * Keyboard height comes from two places, whichever reports one:
 *  - Obsidian's mobile app: it fires `keyboardWillShow` / `keyboardWillHide` on window and
 *    sets `--keyboard-height` on <html> (this is what iOS uses; visualViewport doesn't shrink there);
 *  - `visualViewport` shrinking (browsers / some Android setups).
 * Returns a function that removes the listeners (call it in onClose).
 */
export function keyboardAware(modal: Modal): () => void {
	const el = modal.modalEl;
	el.addClass("mc-kb-aware");
	if (!document.body.hasClass("is-mobile")) return () => {};
	const vv = window.visualViewport;
	const root = document.documentElement;

	const readCssKeyboard = () => parseFloat(getComputedStyle(root).getPropertyValue("--keyboard-height")) || 0;
	const update = () => {
		const fromViewport = vv ? Math.max(0, window.innerHeight - vv.height) : 0;
		const keyboard = Math.max(readCssKeyboard(), fromViewport);
		const open = keyboard > 80;
		el.toggleClass("mc-kb-open", open);
		el.style.setProperty("--mc-space-height", `${Math.round(window.innerHeight - keyboard)}px`);
		el.style.setProperty("--mc-space-top", `${Math.round(vv?.offsetTop ?? 0)}px`);
	};
	// The CSS variable is set around the keyboard events, so look again as the animation runs.
	const timers: number[] = [];
	const soon = () => {
		update();
		for (const ms of [50, 150, 350, 600]) timers.push(window.setTimeout(update, ms));
	};
	const events = ["keyboardWillShow", "keyboardDidShow", "keyboardWillHide", "keyboardDidHide", "resize"];
	for (const e of events) window.addEventListener(e, soon);
	vv?.addEventListener("resize", update);
	vv?.addEventListener("scroll", update);
	const observer = new MutationObserver(update);
	observer.observe(root, { attributes: true, attributeFilter: ["style"] });
	update();
	return () => {
		for (const e of events) window.removeEventListener(e, soon);
		vv?.removeEventListener("resize", update);
		vv?.removeEventListener("scroll", update);
		observer.disconnect();
		timers.forEach((t) => window.clearTimeout(t));
	};
}
