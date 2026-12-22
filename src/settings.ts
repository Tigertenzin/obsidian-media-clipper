import { MediaType } from "./types";
import { IgdbToken } from "./providers/igdb";
import { TitleLanguage } from "./providers/anilist";

export type GenrePicker = "off" | "all" | "none";
export type CoverMode = "link" | "download";
/** How games' developer/publisher lists become {{developer}} / {{publisher}}. */
export type CompanyMode = "first" | "pick" | "all";

/** Renames added in settings version 2 (IGDB genre names). */
export const IGDB_GENRE_RENAMES = ["Role-playing (RPG): RPG", "Platform: Platformer", "Turn-based strategy (TBS): Turn Based"];
export const SETTINGS_VERSION = 2;

export interface TypeSettings {
	enabled: boolean;
	/** Folder for new notes; empty = use the default folder. */
	folder: string;
	/** Folder holding this type's template; empty = use the shared template folder. */
	templateFolder: string;
	/** File name format, rendered with the template engine. */
	fileName: string;
	/** Genre picker before creating: off, on with everything ticked, on with nothing ticked. */
	genrePicker: GenrePicker;
	/** Status new notes start with (written to the status property). Empty = leave the template's value. */
	defaultStatus: string;
}

export interface MediaClipperSettings {
	tmdbApiKey: string;
	igdbClientId: string;
	igdbClientSecret: string;
	igdbToken: IgdbToken | null;
	sgdbApiKey: string;

	defaultFolder: string;
	templateFolder: string;
	/** Where each type's template was before its folder setting changed, so it can be moved along. */
	previousTemplates: Partial<Record<MediaType, string>>;
	openAfterCreate: boolean;
	coverMode: CoverMode;
	coverFolder: string;

	types: Record<MediaType, TypeSettings>;

	tmdbLanguage: string;
	tmdbPosterSize: string;
	includeAdult: boolean;
	/** AniList keeps "adult" as a flag, not a genre: add an "Adult" genre for flagged entries. */
	anilistAdultGenre: boolean;
	/** "country code: tag" per line → {{originTag}} for AniList entries (e.g. KR: manhwa). */
	originTags: string;
	anilistTitleLanguage: TitleLanguage;
	igdbExcludeEditions: boolean;
	sgdbDimensions: string;
	sgdbNsfw: boolean;

	settingsVersion: number;
	companyMode: CompanyMode;
	splitTmdbGenres: boolean;
	genreMap: string;
	/** Frontmatter property holding the source URL, used by "Update metadata". */
	sourceProperty: string;
	/** "tag: type" per line, for matching notes without a link. First match wins. */
	tagTypeMap: string;
	/** Matches at least this sure are ticked automatically in bulk match. */
	matchAutoTick: "high" | "medium";
	/** Notes with any of these tags are never matched by search. */
	matchSkipTags: string;

	/** Frontmatter property for your own status (waiting / current / completed…). */
	statusProperty: string;
	/** Status values to offer besides the ones already used in the vault (comma-separated). */
	statusExtra: string;
	/** Show the status buttons when creating a note, so it can be picked each time. */
	askStatus: boolean;

	lastFilter: MediaType | "all";
}

export const DEFAULT_SETTINGS: MediaClipperSettings = {
	tmdbApiKey: "",
	igdbClientId: "",
	igdbClientSecret: "",
	igdbToken: null,
	sgdbApiKey: "",

	defaultFolder: "Media",
	templateFolder: "Templates/Media Clipper",
	previousTemplates: {},
	openAfterCreate: true,
	coverMode: "link",
	coverFolder: "Media/Covers",

	types: {
		movie: { enabled: true, folder: "", templateFolder: "", fileName: "{{title}} ({{year}})", genrePicker: "off", defaultStatus: "completed" },
		tv: { enabled: true, folder: "", templateFolder: "", fileName: "{{title}} ({{year}})", genrePicker: "off", defaultStatus: "completed" },
		anime: { enabled: true, folder: "", templateFolder: "", fileName: "{{title}}", genrePicker: "off", defaultStatus: "waiting" },
		manga: { enabled: true, folder: "", templateFolder: "", fileName: "{{title}}", genrePicker: "off", defaultStatus: "waiting" },
		game: { enabled: true, folder: "", templateFolder: "", fileName: "{{title}}", genrePicker: "off", defaultStatus: "waiting" },
		book: { enabled: true, folder: "", templateFolder: "", fileName: "{{title}} by {{author}}", genrePicker: "none", defaultStatus: "waiting" },
	},

	tmdbLanguage: "en-US",
	tmdbPosterSize: "w500",
	includeAdult: false,
	anilistAdultGenre: true,
	originTags: "KR: manhwa\nCN: manhua\nTW: manhua\nHK: manhua",
	anilistTitleLanguage: "english",
	igdbExcludeEditions: true,
	sgdbDimensions: "600x900",
	sgdbNsfw: false,

	settingsVersion: SETTINGS_VERSION,
	companyMode: "first",
	splitTmdbGenres: true,
	genreMap: ["Science Fiction: Sci-Fi", ...IGDB_GENRE_RENAMES].join("\n"),
	sourceProperty: "source",
	tagTypeMap: ["anime: anime", "manga: manga", "myGaming: game", "game: game", "novel: book", "book: book", "movie: movie", "tvseries: tv", "tv: tv"].join("\n"),
	matchAutoTick: "high",
	matchSkipTags: "fanfic, hgame",

	statusProperty: "mediaStatus",
	statusExtra: "waiting, current, completed, on hold, abandoned",
	askStatus: true,

	lastFilter: "all",
};

export function mergeSettings(saved: Partial<MediaClipperSettings> | null): MediaClipperSettings {
	const s = Object.assign({}, DEFAULT_SETTINGS, saved ?? {});
	s.previousTemplates = { ...(saved?.previousTemplates ?? {}) };
	s.types = { ...DEFAULT_SETTINGS.types };
	for (const t of Object.keys(DEFAULT_SETTINGS.types) as MediaType[]) {
		s.types[t] = { ...DEFAULT_SETTINGS.types[t], ...(saved?.types?.[t] ?? {}) };
	}
	// Upgrades for people who already have saved settings.
	if (saved && (saved.settingsVersion ?? 1) < 2) {
		const have = new Set(s.genreMap.split("\n").map((l) => l.split(":")[0].trim().toLowerCase()));
		const add = IGDB_GENRE_RENAMES.filter((l) => !have.has(l.split(":")[0].trim().toLowerCase()));
		if (add.length) s.genreMap = [s.genreMap.trimEnd(), ...add].filter(Boolean).join("\n");
	}
	s.settingsVersion = SETTINGS_VERSION;
	return s;
}
