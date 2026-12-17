import { Modal } from "obsidian";

/**
 * On phones the on-screen keyboard covers the bottom of the screen, but a centered
 * modal doesn't know that. `visualViewport` reports the space that's left, so while
 * the keyboard is up the modal is moved to the top and limited to that height.
 * Returns a function that removes the listeners (call it in onClose).
 */
export function keyboardAware(modal: Modal): () => void {
	const el = modal.modalEl;
	el.addClass("mc-kb-aware");
	const vv = window.visualViewport;
	if (!vv || !document.body.hasClass("is-mobile")) return () => {};
	const update = () => {
		const keyboardOpen = vv.height < window.innerHeight * 0.85;
		el.toggleClass("mc-kb-open", keyboardOpen);
		el.style.setProperty("--mc-vv-height", `${Math.round(vv.height)}px`);
		el.style.setProperty("--mc-vv-top", `${Math.round(vv.offsetTop)}px`);
	};
	vv.addEventListener("resize", update);
	vv.addEventListener("scroll", update);
	update();
	return () => {
		vv.removeEventListener("resize", update);
		vv.removeEventListener("scroll", update);
	};
}
