import { Plugin, TFile, TFolder } from "obsidian";
import { BulkUpdateModal } from "./ui/BulkUpdateModal";
import { KeyboardDebugModal } from "./ui/KeyboardDebugModal";
import { inferType, parseTagMap } from "./match";
import { updateActiveNote } from "./update";
import { changeCover } from "./changeCover";
import { createNoteFor } from "./creator";
import { AnilistProvider } from "./providers/anilist";
import { GoodreadsProvider } from "./providers/goodreads";
import { OpenLibraryProvider } from "./providers/openlibrary";
import { IgdbProvider } from "./providers/igdb";
import { SteamGridDb } from "./providers/steamgriddb";
import { TmdbProvider } from "./providers/tmdb";
import { MediaClipperSettings, mergeSettings } from "./settings";
import { MEDIA_LABELS, MEDIA_TYPES, MediaType, Provider, ProviderId } from "./types";
import { SearchModal } from "./ui/SearchModal";
import { MediaClipperSettingTab } from "./ui/SettingTab";

export default class MediaClipperPlugin extends Plugin {
	settings!: MediaClipperSettings;
	providers!: Record<ProviderId, Provider>;
	sgdb!: SteamGridDb;

	async onload() {
		await this.loadSettings();
		const s = () => this.settings;
		this.providers = {
			tmdb: new TmdbProvider(() => ({
				apiKey: s().tmdbApiKey,
				language: s().tmdbLanguage,
				posterSize: s().tmdbPosterSize,
				includeAdult: s().includeAdult,
			})),
			anilist: new AnilistProvider(() => ({
				titleLanguage: s().anilistTitleLanguage,
				includeAdult: s().includeAdult,
				adultGenre: s().anilistAdultGenre,
			})),
			igdb: new IgdbProvider(
				() => ({ clientId: s().igdbClientId, clientSecret: s().igdbClientSecret, excludeEditions: s().igdbExcludeEditions }),
				() => s().igdbToken,
				async (t) => {
					this.settings.igdbToken = t;
					await this.saveSettings();
				},
			),
			goodreads: new GoodreadsProvider(),
			openlibrary: new OpenLibraryProvider(),
		};
		this.sgdb = new SteamGridDb(() => ({ apiKey: s().sgdbApiKey, dimensions: s().sgdbDimensions, nsfw: s().sgdbNsfw }));

		this.addRibbonIcon("clapperboard", "Media Clipper: new media note", () => this.openSearch());
		this.addCommand({ id: "new-media-note", name: "New media note (search all)", callback: () => this.openSearch("all") });
		for (const t of MEDIA_TYPES) {
			this.addCommand({ id: `new-${t}-note`, name: `New ${MEDIA_LABELS[t].toLowerCase()} note`, callback: () => this.openSearch(t) });
		}
		this.addCommand({
			id: "update-note-metadata",
			name: "Update metadata of current note",
			checkCallback: (checking) => {
				const f = this.app.workspace.getActiveFile();
				if (!f || f.extension !== "md") return false;
				if (!checking) void updateActiveNote(this);
				return true;
			},
		});
		this.addCommand({
			id: "change-cover",
			name: "Change cover of current note",
			checkCallback: (checking) => {
				const f = this.app.workspace.getActiveFile();
				if (!f || f.extension !== "md") return false;
				if (!checking) void changeCover(this, f);
				return true;
			},
		});
		this.addCommand({
			id: "bulk-update-metadata",
			name: "Bulk update metadata (notes with a source link)…",
			callback: () => new BulkUpdateModal(this, "link").open(),
		});
		this.addCommand({
			id: "bulk-match-by-search",
			name: "Bulk match by search (notes without a source link)…",
			callback: () => new BulkUpdateModal(this, "search").open(),
		});
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (file instanceof TFolder) {
					menu.addItem((i) =>
						i
							.setTitle("Bulk update media metadata")
							.setIcon("refresh-cw")
							.onClick(() => new BulkUpdateModal(this, "link", file.path).open()),
					);
					menu.addItem((i) =>
						i
							.setTitle("Bulk match media notes by search")
							.setIcon("search")
							.onClick(() => new BulkUpdateModal(this, "search", file.path).open()),
					);
					return;
				}
				if (!(file instanceof TFile) || file.extension !== "md") return;
				const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
				if (!fm?.[this.settings.sourceProperty] && !inferType(fm ?? {}, parseTagMap(this.settings.tagTypeMap))) return;
				menu.addItem((i) =>
					i
						.setTitle("Update media metadata")
						.setIcon("refresh-cw")
						.onClick(async () => {
							await this.app.workspace.getLeaf(false).openFile(file);
							await updateActiveNote(this);
						}),
				);
				if (fm?.[this.settings.sourceProperty]) {
					menu.addItem((i) =>
						i
							.setTitle("Change media cover")
							.setIcon("image")
							.onClick(() => void changeCover(this, file)),
					);
				}
			}),
		);
		this.addCommand({
			id: "keyboard-diagnostics",
			name: "Debug: keyboard diagnostics (phones)",
			callback: () => new KeyboardDebugModal(this.app).open(),
		});
		this.addSettingTab(new MediaClipperSettingTab(this.app, this));
	}

	openSearch(filter?: MediaType | "all") {
		new SearchModal(this, filter ?? this.settings.lastFilter, (r) => void createNoteFor(this, r), { openExisting: true }).open();
	}

	/** Providers that serve the given types, in display order. */
	providersFor(types: MediaType[]): Provider[] {
		return (["tmdb", "anilist", "igdb", "goodreads"] as ProviderId[])
			.map((id) => this.providers[id])
			.filter((p) => p.types.some((t) => types.includes(t)));
	}

	enabledTypes(): MediaType[] {
		return MEDIA_TYPES.filter((t) => this.settings.types[t].enabled);
	}

	async loadSettings() {
		const saved = await this.loadData();
		this.settings = mergeSettings(saved);
		if (saved && saved.settingsVersion !== this.settings.settingsVersion) await this.saveSettings();
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}
