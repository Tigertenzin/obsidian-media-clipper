import { App, Notice, PluginSettingTab, Setting, TFile } from "obsidian";
import { FolderSuggest } from "./FolderSuggest";
import { knownStatuses } from "../status";
import type MediaClipperPlugin from "../main";
import { ensureTemplate, rememberTemplates, templatePath, templateToMove, writeDefaultTemplate } from "../creator";
import { errMsg } from "../util";
import { CompanyMode, CoverMode, GenrePicker } from "../settings";
import { TitleLanguage } from "../providers/anilist";
import { MEDIA_LABELS, MEDIA_TYPES } from "../types";

export class MediaClipperSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: MediaClipperPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const p = this.plugin;
		const s = p.settings;
		const save = () => p.saveSettings();
		containerEl.empty();

		// ---------------- API keys
		new Setting(containerEl).setName("API keys").setHeading();
		containerEl.createEl("p", {
			cls: "setting-item-description",
			text: "AniList and Goodreads need no key. Keys are stored in this plugin's data.json inside your vault — keep that file out of public repos.",
		});

		secret(
			new Setting(containerEl)
				.setName("TMDB API key")
				.setDesc("Either the v3 API key or the v4 API Read Access Token, from themoviedb.org → Settings → API."),
			s.tmdbApiKey,
			async (v) => {
				s.tmdbApiKey = v;
				await save();
			},
		);
		secret(
			new Setting(containerEl).setName("Twitch Client ID (IGDB)").setDesc("From dev.twitch.tv/console → Applications."),
			s.igdbClientId,
			async (v) => {
				s.igdbClientId = v;
				s.igdbToken = null;
				await save();
			},
		);
		secret(new Setting(containerEl).setName("Twitch Client Secret (IGDB)"), s.igdbClientSecret, async (v) => {
			s.igdbClientSecret = v;
			s.igdbToken = null;
			await save();
		});
		secret(
			new Setting(containerEl).setName("SteamGridDB API key").setDesc("From steamgriddb.com → Preferences → API. Without it, games use IGDB's cover."),
			s.sgdbApiKey,
			async (v) => {
				s.sgdbApiKey = v;
				await save();
			},
		);
		new Setting(containerEl)
			.setName("Test connections")
			.setDesc("Runs a small search on every source.")
			.addButton((b) => b.setButtonText("Test").onClick(() => this.testConnections()));

		// ---------------- Notes
		new Setting(containerEl).setName("Notes").setHeading();
		new Setting(containerEl)
			.setName("Default folder")
			.setDesc("Where new notes go, unless a media type sets its own folder below.")
			.addText((t) => {
				new FolderSuggest(this.app, t.inputEl);
				t.setPlaceholder("e.g. 07 - Reading")
					.setValue(s.defaultFolder)
					.onChange(async (v) => {
						s.defaultFolder = v.trim();
						await save();
					});
			});

		const templateSetting = new Setting(containerEl).setName("Template folder");
		const templateDesc = templateSetting.descEl;
		const templatePathRefreshers: (() => void)[] = [];
		const refreshTemplateStatus = () => {
			templatePathRefreshers.forEach((f) => f());
			templateDesc.empty();
			templateDesc.createDiv({
				text: "Used for every media type, unless a type sets its own under Media types below. Holds one file per type (movie.md, tv.md, anime.md, manga.md, game.md, book.md). Missing ones are created the first time they're needed. If you change the folder, your existing templates are moved to it at that point, or right away with the button.",
			});
			const toMove = MEDIA_TYPES.filter((t) => templateToMove(p, t));
			const missing = MEDIA_TYPES.filter(
				(t) => !toMove.includes(t) && !(this.app.vault.getAbstractFileByPath(templatePath(p, t)) instanceof TFile),
			);
			if (toMove.length) {
				templateDesc.createDiv({ cls: "mc-template-status mc-missing", text: `Still in the previous folder: ${toMove.join(", ")}` });
				if (!missing.length) return;
			}
			templateDesc.createDiv({
				cls: missing.length ? "mc-template-status mc-missing" : "mc-template-status mc-ok",
				text: missing.length
					? missing.length === MEDIA_TYPES.length
						? "No templates yet — the built-in defaults are used."
						: `Not created yet (built-in default used): ${missing.join(", ")}`
					: "✓ All 6 templates found.",
			});
		};
		templateSetting
			.addText((t) => {
				new FolderSuggest(this.app, t.inputEl);
				t.setValue(s.templateFolder).onChange(async (v) => {
					rememberTemplates(p);
					s.templateFolder = v.trim();
					await save();
					refreshTemplateStatus();
				});
			})
			.addButton((b) =>
				b.setButtonText("Move / create templates").onClick(async () => {
					try {
						const n = { exists: 0, moved: 0, created: 0 };
						for (const t of MEDIA_TYPES) n[await ensureTemplate(p, t)]++;
						const did = [n.moved && `moved ${n.moved}`, n.created && `created ${n.created}`].filter(Boolean).join(", ");
						new Notice(did ? `Templates: ${did}.` : "All templates are already in place.");
					} catch (e) {
						new Notice(`Couldn't create templates: ${errMsg(e)}`);
					}
					refreshTemplateStatus();
				}),
			);
		new Setting(containerEl).setName("Open note after creating").addToggle((t) =>
			t.setValue(s.openAfterCreate).onChange(async (v) => {
				s.openAfterCreate = v;
				await save();
			}),
		);
		new Setting(containerEl)
			.setName("Covers")
			.setDesc("Link to the image online, or download it into the vault. Downloaded covers set {{cover}} to a [[wikilink]]; {{coverUrl}} is always the online link.")
			.addDropdown((d) =>
				d
					.addOption("link", "Link")
					.addOption("download", "Download")
					.setValue(s.coverMode)
					.onChange(async (v) => {
						s.coverMode = v as CoverMode;
						await save();
					}),
			);
		new Setting(containerEl)
			.setName("Cover folder")
			.setDesc('Where downloaded covers are saved — when "Covers" is set to Download, and when "Change cover" saves a cover into the vault.')
			.addText((t) => {
				new FolderSuggest(this.app, t.inputEl);
				t.setValue(s.coverFolder).onChange(async (v) => {
					s.coverFolder = v.trim();
					await save();
				});
			});

		// ---------------- Status
		new Setting(containerEl).setName("Status").setHeading();
		new Setting(containerEl)
			.setName("Status property")
			.setDesc("The property for your own status (waiting, current, completed…). New notes get it set to the type's default status below. Updates never change it.")
			.addText((t) =>
				t.setValue(s.statusProperty).onChange(async (v) => {
					s.statusProperty = v.trim();
					await save();
				}),
			);
		new Setting(containerEl)
			.setName("Pick the status when creating a note")
			.setDesc("Shows your statuses as buttons in the last step, with the type's default selected. Off: the default is used.")
			.addToggle((t) =>
				t.setValue(s.askStatus).onChange(async (v) => {
					s.askStatus = v;
					await save();
				}),
			);
		const statuses = knownStatuses(p);
		new Setting(containerEl)
			.setName("Other status values")
			.setDesc(`Comma-separated, offered besides the ones your notes already use (${statuses.slice(0, 8).join(", ")}${statuses.length > 8 ? "…" : ""}).`)
			.addText((t) =>
				t.setValue(s.statusExtra).onChange(async (v) => {
					s.statusExtra = v;
					await save();
				}),
			);

		// ---------------- Genres
		new Setting(containerEl).setName("Genres").setHeading();
		new Setting(containerEl)
			.setName("Split TMDB combined genres")
			.setDesc('TV genres like "Sci-Fi & Fantasy" become "Sci-Fi" and "Fantasy".')
			.addToggle((t) =>
				t.setValue(s.splitTmdbGenres).onChange(async (v) => {
					s.splitTmdbGenres = v;
					await save();
				}),
			);
		new Setting(containerEl)
			.setName("Rename genres")
			.setDesc('One per line, "From: To" — applies to every source. Leave "To" empty to drop a genre, e.g. "Audiobook:".')
			.addTextArea((t) => {
				t.inputEl.rows = 5;
				t.inputEl.addClass("mc-genre-map");
				t.setValue(s.genreMap).onChange(async (v) => {
					s.genreMap = v;
					await save();
				});
			});

		// ---------------- Updating
		new Setting(containerEl).setName("Updating notes").setHeading();
		new Setting(containerEl)
			.setName("Source property")
			.setDesc('"Update metadata of current note" looks up the link in this property. Notes without one can be matched by searching.')
			.addText((t) =>
				t.setValue(s.sourceProperty).onChange(async (v) => {
					s.sourceProperty = v.trim() || "source";
					await save();
				}),
			);

		// ---------------- Matching
		new Setting(containerEl).setName("Matching notes without a link").setHeading();
		containerEl.createEl("p", {
			cls: "setting-item-description",
			text: "Used by \"Bulk match by search\" and by \"Update metadata\" on a note without a usable link: the tags say what a note is, and its file name is searched (years, \"(…)\" parts and \"by Author\" are used as hints).",
		});
		new Setting(containerEl)
			.setName("Tags → media type")
			.setDesc('One "tag: type" per line. Types: movie, tv, anime, manga, game, book. The first line that matches a note wins, so list "anime" before "tvseries".')
			.addTextArea((t) => {
				t.inputEl.rows = 8;
				t.inputEl.addClass("mc-genre-map");
				t.setValue(s.tagTypeMap).onChange(async (v) => {
					s.tagTypeMap = v;
					await save();
				});
			});
		new Setting(containerEl)
			.setName("Skip notes tagged")
			.setDesc("Comma-separated. Bulk match by search ignores notes with any of these tags (e.g. fanfics, games from sites the plugin doesn't cover).")
			.addText((t) =>
				t.setValue(s.matchSkipTags).onChange(async (v) => {
					s.matchSkipTags = v;
					await save();
				}),
			);
		new Setting(containerEl)
			.setName("Tick matches automatically")
			.setDesc("In bulk match, matches less sure than this start unticked.")
			.addDropdown((d) =>
				d
					.addOptions({ high: "Exact and sure matches", medium: "Also probable matches" })
					.setValue(s.matchAutoTick)
					.onChange(async (v) => {
						s.matchAutoTick = v as "high" | "medium";
						await save();
					}),
			);

		// ---------------- Per type
		new Setting(containerEl).setName("Media types").setHeading();
		for (const type of MEDIA_TYPES) {
			const ts = s.types[type];
			const details = containerEl.createEl("details", { cls: "mc-type-settings" });
			details.createEl("summary", { text: `${MEDIA_LABELS[type]}${ts.enabled ? "" : " (off)"}` });
			new Setting(details).setName("Enabled").addToggle((t) =>
				t.setValue(ts.enabled).onChange(async (v) => {
					ts.enabled = v;
					await save();
				}),
			);
			new Setting(details)
				.setName("Folder")
				.setDesc("Leave empty to use the default folder.")
				.addText((t) => {
					new FolderSuggest(this.app, t.inputEl);
					t.setPlaceholder(s.defaultFolder || "default folder")
						.setValue(ts.folder)
						.onChange(async (v) => {
							ts.folder = v.trim();
							await save();
						});
				});
			new Setting(details)
				.setName("File name")
				.setDesc("Template syntax, e.g. {{title}} ({{year}})")
				.addText((t) =>
					t.setValue(ts.fileName).onChange(async (v) => {
						ts.fileName = v;
						await save();
					}),
				);
			new Setting(details)
				.setName("Default status")
				.setDesc(`Written to "${s.statusProperty || "(no status property)"}" when a note is created.`)
				.addDropdown((d) => {
					d.addOption("", "(keep the template's value)");
					for (const v of statuses) d.addOption(v, v);
					if (ts.defaultStatus && !statuses.includes(ts.defaultStatus)) d.addOption(ts.defaultStatus, ts.defaultStatus);
					d.setValue(ts.defaultStatus).onChange(async (v) => {
						ts.defaultStatus = v;
						await save();
					});
				});
			new Setting(details)
				.setName("Genre picker")
				.setDesc("Choose which genres to keep before the note is created.")
				.addDropdown((d) =>
					d
						.addOption("off", "Off — keep all genres")
						.addOption("all", "On — all ticked")
						.addOption("none", "On — none ticked")
						.setValue(ts.genrePicker)
						.onChange(async (v) => {
							ts.genrePicker = v as GenrePicker;
							await save();
						}),
				);
			new Setting(details)
				.setName("Template folder")
				.setDesc("Leave empty to use the shared template folder.")
				.addText((t) => {
					new FolderSuggest(this.app, t.inputEl);
					templatePathRefreshers.push(() => t.setPlaceholder(s.templateFolder || "vault root"));
					t.setValue(ts.templateFolder).onChange(async (v) => {
						rememberTemplates(p);
						ts.templateFolder = v.trim();
						await save();
						refreshTemplateStatus();
					});
				});
			const templateFile = new Setting(details).setName("Template");
			templatePathRefreshers.push(() => templateFile.setDesc(templatePath(p, type)));
			templateFile
				.addButton((b) =>
					b.setButtonText("Open template").onClick(async () => {
						try {
							await ensureTemplate(p, type);
							refreshTemplateStatus();
							const f = this.app.vault.getAbstractFileByPath(templatePath(p, type));
							if (f instanceof TFile) {
								(this.app as any).setting?.close?.();
								await this.app.workspace.getLeaf("tab").openFile(f);
							}
						} catch (e) {
							new Notice(`Couldn't open template: ${errMsg(e)}`);
						}
					}),
				)
				.addButton((b) =>
					b
						.setButtonText("Reset to default")
						.setWarning()
						.onClick(async () => {
							if (!confirm(`Overwrite ${templatePath(p, type)} with the built-in default?`)) return;
							await writeDefaultTemplate(p, type);
							refreshTemplateStatus();
							new Notice(`Reset ${templatePath(p, type)}.`);
						}),
				);
		}

		refreshTemplateStatus();

		// ---------------- Sources
		new Setting(containerEl).setName("Sources").setHeading();
		new Setting(containerEl).setName("Include adult results").setDesc("TMDB and AniList.").addToggle((t) =>
			t.setValue(s.includeAdult).onChange(async (v) => {
				s.includeAdult = v;
				await save();
			}),
		);
		new Setting(containerEl)
			.setName("TMDB language")
			.setDesc("For titles and synopses, e.g. en-US, ja-JP.")
			.addText((t) =>
				t.setValue(s.tmdbLanguage).onChange(async (v) => {
					s.tmdbLanguage = v.trim();
					await save();
				}),
			);
		new Setting(containerEl).setName("TMDB poster size").addDropdown((d) =>
			d
				.addOptions({ w342: "w342", w500: "w500", w780: "w780", original: "original" })
				.setValue(s.tmdbPosterSize)
				.onChange(async (v) => {
					s.tmdbPosterSize = v;
					await save();
				}),
		);
		new Setting(containerEl)
			.setName('AniList: add an "Adult" genre')
			.setDesc("AniList marks adult entries with a flag, not a genre. Adds \"Adult\" to their genres ({{isAdult}} is also available in templates).")
			.addToggle((t) =>
				t.setValue(s.anilistAdultGenre).onChange(async (v) => {
					s.anilistAdultGenre = v;
					await save();
				}),
			);
		new Setting(containerEl)
			.setName("AniList: tag by country")
			.setDesc('One "country code: tag" per line. Sets {{originTag}} (used in the manga template\'s tags), e.g. KR: manhwa, CN: manhua. Empty for countries not listed (e.g. Japan).')
			.addTextArea((t) => {
				t.inputEl.rows = 4;
				t.inputEl.addClass("mc-genre-map");
				t.setValue(s.originTags).onChange(async (v) => {
					s.originTags = v;
					await save();
				});
			});
		new Setting(containerEl).setName("AniList title language").addDropdown((d) =>
			d
				.addOptions({ english: "English (fallback: romaji)", romaji: "Romaji", native: "Native" })
				.setValue(s.anilistTitleLanguage)
				.onChange(async (v) => {
					s.anilistTitleLanguage = v as TitleLanguage;
					await save();
				}),
		);
		new Setting(containerEl)
			.setName("Hide game editions")
			.setDesc("Leave out IGDB's Deluxe/GOTY editions from search results.")
			.addToggle((t) =>
				t.setValue(s.igdbExcludeEditions).onChange(async (v) => {
					s.igdbExcludeEditions = v;
					await save();
				}),
			);
		new Setting(containerEl)
			.setName("Game developer & publisher")
			.setDesc("IGDB often lists several studios. Sets {{developer}} and {{publisher}}; the full lists are always in {{developers}} / {{publishers}}.")
			.addDropdown((d) =>
				d
					.addOptions({ first: "First in list", pick: "Choose from list when creating", all: "Full list, comma-separated" })
					.setValue(s.companyMode)
					.onChange(async (v) => {
						s.companyMode = v as CompanyMode;
						await save();
					}),
			);
		new Setting(containerEl)
			.setName("SteamGridDB cover sizes")
			.setDesc("Comma-separated. Portrait: 600x900, 342x482, 660x930. Empty = every size.")
			.addText((t) =>
				t.setValue(s.sgdbDimensions).onChange(async (v) => {
					s.sgdbDimensions = v.trim();
					await save();
				}),
			);
		new Setting(containerEl).setName("SteamGridDB: allow NSFW covers").addToggle((t) =>
			t.setValue(s.sgdbNsfw).onChange(async (v) => {
				s.sgdbNsfw = v;
				await save();
			}),
		);
	}

	private async testConnections() {
		const p = this.plugin;
		const checks: [string, () => Promise<number>][] = [
			["TMDB", async () => (await p.providers.tmdb.search("Dune", ["movie"])).length],
			["AniList", async () => (await p.providers.anilist.search("Frieren", ["anime"])).length],
			["IGDB", async () => (await p.providers.igdb.search("Hades", ["game"])).length],
			["SteamGridDB", async () => (await p.sgdb.search("Hades")).length],
			["Goodreads", async () => (await p.providers.goodreads.search("Project Hail Mary", ["book"])).length],
			["Open Library (backup)", async () => (await p.providers.openlibrary.search("Project Hail Mary", ["book"])).length],
		];
		const lines: string[] = [];
		for (const [name, run] of checks) {
			try {
				const n = await run();
				lines.push(`✅ ${name}: ${n} results`);
			} catch (e) {
				lines.push(`❌ ${name}: ${errMsg(e)}`);
			}
		}
		new Notice(lines.join("\n"), 10000);
	}
}

function secret(setting: Setting, value: string, onChange: (v: string) => Promise<void>) {
	setting.addText((t) => {
		t.inputEl.type = "password";
		t.inputEl.addClass("mc-secret");
		t.setValue(value).onChange((v) => onChange(v.trim()));
	});
}
