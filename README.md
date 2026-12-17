# Media Clipper

An Obsidian plugin that creates notes for movies, TV series, anime, manga, video games and books. Search from inside Obsidian, pick a result, and the details are filled into your own template.

| Media | Source | Key needed |
|---|---|---|
| Movies, TV series | [TMDB](https://www.themoviedb.org) | Yes (free) |
| Anime, manga | [AniList](https://anilist.co) | No |
| Video games | [IGDB](https://www.igdb.com), covers from [SteamGridDB](https://www.steamgriddb.com) | Yes, Twitch app + SteamGridDB key (both free) |
| Books | [Goodreads](https://www.goodreads.com) | No |

Goodreads has no public API, so the plugin reads the data each book page already includes. If Goodreads changes its site, that part may break until it's updated.

## Install (BRAT)

1. Install **BRAT** from Community plugins.
2. BRAT → *Add Beta plugin* → `Tigertenzin/obsidian-media-clipper`.
3. Enable **Media Clipper**, then add your keys in its settings.

## Use

- Ribbon icon (clapperboard) or the command **Media Clipper: New media note (search all)**. There's also one command per media type.
- Type to search, or paste a TMDB / AniList / IGDB / Goodreads link.
- **Tab / Shift+Tab** switches the media-type filter, **↑/↓** moves, **Enter** picks.
- Games: the plugin matches a SteamGridDB entry (by Steam app ID when IGDB has one, otherwise by name) and lets you pick a cover. You can also search SteamGridDB for a different match.
- Genre picker (optional, per media type): tick the genres you want before the note is written. It's on for books by default, with nothing ticked.

### Updating existing notes

Command **Media Clipper: Update metadata of current note**, or right-click a note → *Update media metadata*:

- The item is looked up from the note's `source` property (any TMDB / AniList / IGDB / Goodreads link). A note without one opens a search box pre-filled with its name, and the found link is added to the note.
- The note's type template is rendered and compared with the frontmatter. Only template properties that use a `{{variable}}` count; fixed defaults like `mediaStatus: [waiting]` are never touched.
- A list of differences opens. **Missing and empty properties are ticked**; properties where your note has a different value, and list items to add (e.g. extra genres), are not ticked, so nothing you've edited gets overwritten unless you choose to.
- `cover` is only filled when empty, and `source` is never changed. The note body isn't touched.

### Bulk update

Command **Media Clipper: Bulk update metadata…**, or right-click a folder → *Bulk update media metadata*:

1. Pick a folder (with or without subfolders), the media types, and whether to also list values that differ from your notes (off = only fill empty or missing properties).
2. **Scan** looks up every note with a source link and works out what would change. Nothing is written yet. AniList and IGDB are fetched in batches, so ~1,200 notes take about a minute. Goodreads goes slowly on purpose.
3. **Review:** every note with updates is listed with a checkbox. Expand a note to tick or untick single properties, or click a property chip at the top to tick or untick it in every note. Notes that couldn't be checked are listed separately.
4. **Apply** writes only what's ticked.

### Games: developer and publisher

IGDB often lists several studios. *Settings → Game developer & publisher* sets what `{{developer}}` and `{{publisher}}` contain: the first studio (default), a choice made when creating the note, or the full comma-separated list. `{{developers}}` / `{{publishers}}` always hold the full lists.

### Genres

- **Split TMDB combined genres** (on by default): `Sci-Fi & Fantasy` → `Sci-Fi`, `Fantasy`.
- **Rename genres:** one `From: To` per line, for every source, e.g. `Science Fiction: Sci-Fi`, `Role-playing (RPG): RPG`. An empty `To` drops the genre. Defaults: `Science Fiction: Sci-Fi`, `Role-playing (RPG): RPG`, `Platform: Platformer`, `Turn-based strategy (TBS): Turn Based`.

## Getting keys

- **TMDB:** themoviedb.org → Settings → API → request a key. Either the *API Key* or the *API Read Access Token* works.
- **IGDB:** [dev.twitch.tv/console](https://dev.twitch.tv/console) → Register Your Application. Name: anything. OAuth Redirect URL: `http://localhost`. Category: *Application Integration*. Client type: *Confidential*. Then copy the **Client ID** and generate a **Client Secret**. (Twitch requires two-factor auth on your account first.)
- **SteamGridDB:** log in → Preferences → API → generate a key.

Keys are stored in the plugin's `data.json` inside your vault.

## Templates

Each media type has its own template file in the template folder (default `Templates/Media Clipper`): `movie.md`, `tv.md`, `anime.md`, `manga.md`, `game.md`, `book.md`. Missing files are created from the built-in defaults the first time they're needed, or with **Create missing templates** in settings.

The syntax follows the Obsidian Web Clipper:

```
{{title}}                       variable
{{genres|join:", "}}            filters, with arguments
{{authors[0]}}  {{a.b}}         index / property
{% if episodes %}…{% else %}…{% endif %}
{% for g in genres %}- {{g}}
{% endfor %}
```

**Frontmatter keeps real types.** Unquoted `{{…}}` is fine in frontmatter, e.g. `genre: {{genres}}`. When a property value is a single `{{expression}}`, its type is kept: lists stay YAML lists and numbers stay numbers. Empty values become empty properties.

**Filters:** `join` `split` `first` `last` `slice` `length` `unique` `list` `numbered` `wikilink` `link` `image` `tag` `wrap` `trim` `lower` `upper` `capitalize` `title` `replace` (with `"/regex/flags"` support) `truncate` `safe_name` `strip_tags` `markdown` `blockquote` `callout` `default` `string` `number` `round` `calc` `date`.

### Variables

Available for every type: `title` `year` `releaseDate` `description` `genres` `allGenres` `cover` `coverUrl` `url` `id` `mediaType` `mediaLabel` `provider` `date` `today` `time`

- `genres` is what you ticked in the genre picker, and `allGenres` is everything the source returned.
- With cover downloading on, `cover` is a `[[wikilink]]` to the downloaded file and `coverPath` is its path. `coverUrl` is always the online link.

| Type | Extra variables |
|---|---|
| Movie (TMDB) | `originalTitle` `tagline` `runtime` `directors` `writers` `cast` `studios` `countries` `language` `collection` `seriesName` (collection without " Collection") `status` `tmdbRating` `imdbId` `backdrop` |
| TV (TMDB) | as movie, plus `seasons` `episodes` `creators` `networks` `endDate` `lastAirDate` |
| Anime / manga (AniList) | `titleEnglish` `titleRomaji` `titleNative` `synonyms` `startDate` `endDate` `status` `format` `source` `country` `season` `seasonYear` `episodes` `episodeDuration` `chapters` `volumes` `studios` `authors` `artists` `staff` `tagsAnilist` `averageScore` `idMal` `isAdult` `banner` |
| Game (IGDB) | `developer` `publisher` (see setting) `developers` `publishers` `platforms` `themes` `gameModes` `perspectives` `franchises` `series` `franchise` (first franchise, else series) `storyline` `gameType` `steamAppId` `sgdbId` `igdbRating` `criticRating` `coverIgdb` |
| Book (Goodreads) | `author` `authors` `contributors` `titleComplete` `originalTitle` `pages` `format` `publisher` `isbn` `isbn13` `asin` `language` `editionDate` `series` `seriesPosition` `allSeries` `goodreadsRating` `ratingsCount` `awards` `characters` `places` |

`status` for AniList is one of `Finished`, `Releasing`, `Not Yet Released`, `Cancelled`, `Hiatus`. Book `year` / `releaseDate` are the *first* publication date; `editionDate` is the edition's.

## Development

```
npm install
npm run dev        # watch build → main.js
npm test           # template engine unit tests
MC_KEYS_FILE=/path/to/file npm run test:live [-- <type> <query>]
```

`node test/run.mjs compare "<vault folder>" [anilistSample] [outDir]` re-fetches existing notes in a folder (read-only) and writes a per-property report of what matches and what would change. `MC_MATCH=<regex>` limits it to matching source URLs.

`test:live` calls the real APIs and writes rendered notes to `test/out/`. It reads `KEY=value` lines (`TMDB_API_KEY`, `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `STEAMGRIDDB_API_KEY`) from `MC_KEYS_FILE`, or from environment variables.

Releases are built by GitHub Actions when a version tag is pushed. Bump `manifest.json`, `package.json` and `versions.json`, then `git tag x.y.z && git push --tags`.
