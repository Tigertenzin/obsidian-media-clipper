import { AbstractInputSuggest, App, TFolder } from "obsidian";

/** Suggests vault folders as you type in a text field. */
export class FolderSuggest extends AbstractInputSuggest<TFolder> {
	constructor(app: App, private input: HTMLInputElement) {
		super(app, input);
	}

	protected getSuggestions(query: string): TFolder[] {
		const q = query.toLowerCase().trim();
		const folders = this.app.vault.getAllLoadedFiles().filter((f): f is TFolder => f instanceof TFolder && !f.isRoot());
		const hits = folders.filter((f) => f.path.toLowerCase().includes(q));
		// Folders whose name starts with the query first, then shorter paths.
		const rank = (f: TFolder) => (f.name.toLowerCase().startsWith(q) ? 0 : f.path.toLowerCase().startsWith(q) ? 1 : 2);
		return hits.sort((a, b) => rank(a) - rank(b) || a.path.length - b.path.length || a.path.localeCompare(b.path)).slice(0, 50);
	}

	renderSuggestion(folder: TFolder, el: HTMLElement): void {
		el.setText(folder.path);
	}

	selectSuggestion(folder: TFolder): void {
		this.input.value = folder.path;
		this.input.trigger("input");
		this.close();
	}
}
