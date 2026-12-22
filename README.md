# Media Clipper

An Obsidian plugin that creates notes for movies, TV series, anime, manga, video games and books. Search from inside Obsidian, pick a result, and the details are filled into your own template.

| Media | Source | Key needed |
|---|---|---|
| Movies, TV series | [TMDB](https://www.themoviedb.org) | Yes (free) |
| Anime, manga | [AniList](https://anilist.co) | No |
| Video games | [IGDB](https://www.igdb.com), covers from [SteamGridDB](https://www.steamgriddb.com) | Yes, Twitch app + SteamGridDB key (both free) |
| Books | [Goodreads](https://www.goodreads.com) | No |

Goodreads has no public API, so the plugin reads the data each book page already includes. If Goodreads changes its site, that part may break until it's updated. When Goodreads blocks requests there are two fallbacks:

- **Book page blocked, search still working:** the note is created from the search result (title, author, pages, cover, short description) with its Goodreads link. Run *Update metadata* on it later to fill in the rest.
- **Search blocked too:** [Open Library](https://openlibrary.org) is searched instead. The note gets basic info and an Open Library link. *Update metadata* or *Bulk match by search* then matches it to Goodreads and replaces the link.

## Install (BRAT)

1. Install **BRAT** from Community plugins.
2. BRAT → *Add Beta plugin* → `Tigertenzin/obsidian-media-clipper`.
3. Enable **Media Clipper**, then add your keys in its settings.

## Use

- Ribbon icon (clapperboard) or the command **Media Clipper: New media note (search all)**. There's also one command per media type.
- Type to search, or paste a TMDB / AniList / IGDB / Goodreads link.
- **Tab / Shift+Tab** switches the media-type filter, **↑/↓** moves, **Enter** picks.
- **Already in your vault:** results you already have a note for are marked, with an **Open note** button.
  - "In your vault": a note's `source` links to that exact entry. Picking the result opens that note.
  - "Maybe in your vault": a note of the same type has the same name but no matching link.
- Games: the plugin matches a SteamGridDB entry (by Steam app ID when IGDB has one, otherwise by name) and lets you pick a cover. You can also search SteamGridDB for a different match.
- Genre picker (optional, per media type): tick the genres you want before the note is written. It's on for books by default, with nothing ticked.

### Changing a cover

Command **Change cover of current note**, or right-click a note → *Change media cover*. It needs the note's `source` link.

| Type | Covers offered |
|---|---|
| Games | SteamGridDB grids, with a search to switch to a different SteamGridDB game, plus IGDB's cover |
| Books | The current Goodreads cover, other Goodreads editions (best effort, since that page is often blocked), and Open Library edition covers with publisher, year and format (English editions first) |
| Movies / TV | TMDB's posters, best rated first |
| Anime / manga | AniList's single cover |

You can also paste any image link.

**Downloaded covers.** If the note's cover is an image in your vault (`[[Media/Covers/….jpg]]`), the picker shows it and says it's a local file.
- **Save the new cover in the vault:** a toggle, on by default when the old one was local or *Covers → Download* is on.
- **Old image:** moved to the trash, following your *Deleted files* setting so it can be restored, unless another note links to or embeds it; then it's kept and the picker says which notes use it. You can switch the trashing off.
- **File name:** the new download takes the old image's name.

### Updating one note

Command **Media Clipper: Update metadata of current note**, or right-click a note → *Update media metadata*:

- **With a TMDB / AniList / IGDB / Goodreads `source` link:** that entry is looked up.
- **With a Steam store or RAWG link:** it's matched to IGDB exactly (by Steam app id, or by RAWG's game slug, which is usually the same as IGDB's).
- **Otherwise:** a search box opens. The media type comes from the note's tags (see *Matching* below) and the name from its file name. Whatever you pick replaces the old `source` link.

The window always opens, even when nothing differs. It shows:
- what was matched, with cover and link;
- the changes: new and empty properties are ticked; values different from your note, and extra list items, are not;
- every property that's already the same;
- a **Wrong match? Search…** button.

Fixed template values like `mediaStatus: [waiting]` are never compared, and `cover` is only filled when empty.

**Empty or missing sections are filled too.** This covers template sections that use a variable, like `## Synopsis:` with `{{description}}`. It works in both the single-note and the bulk update.
- **Empty in your note:** the section is filled. A section with nothing but a link counts as empty, and headings match with or without a trailing colon.
- **Missing from your note:** the section is offered as a new one (shown as "new").
  - The template's first section, like Synopsis, goes at the top, under a `# Title` line if the note starts with one.
  - Later sections go before the next heading they precede in the template.
- **Different text in your note:** offered as a replacement, shown old vs new and **unticked**. In bulk it only appears with *Also show values that differ* on.
  - A section that already contains the source's text, plus your own lines, counts as the same.
  - Only the text up to the section's first sub-heading is replaced; sub-headings are kept.
  - The replacement is skipped if the text changed after the scan.
- **Never touched:** the rest of the note, and the `# {{title}}` heading, which is never added.

### Bulk update (notes with a source link)

Command **Bulk update metadata (notes with a source link)…**, or right-click a folder → *Bulk update media metadata*:

1. Pick a folder (with or without subfolders), the media types, and whether to also list values that differ from your notes (off = only fill empty or missing properties).
2. **Scan** looks up every note with a TMDB / AniList / IGDB / Goodreads link and works out what would change. Nothing is written yet. AniList and IGDB are fetched in batches, so ~1,200 notes take about a minute. Goodreads goes slowly on purpose: about 4 seconds per book (see *Goodreads in bulk runs* below).
3. **Review:** every note with updates is listed with a checkbox. Expand a note to tick or untick single properties, or click a property chip at the top to tick or untick it in every note.
4. **Apply** writes only what's ticked.

#### Running in the background

Long scans don't have to block Obsidian. Press **Run in background** (or just close the window) while a scan is going, and keep working:

- On desktop the status bar shows the progress. Click it to reopen the window.
- When the scan finishes, a notice says how many notes have updates. Click or tap it to open the review.
- The command **Show bulk run (progress or results)** reopens the window at any time, which is the way back on a phone.
- Closing the review keeps the results until you start a new bulk run.
- Only one bulk run goes at a time. Starting another while one is scanning shows the running one.

#### Goodreads in bulk runs

Goodreads publishes no rate limit, and its bot protection reacts to bursts of requests. Bulk runs therefore pace Goodreads more carefully than single notes do:

- Book pages are spaced 3–5 seconds apart, so 100 books take about 7 minutes. Searches keep their normal pace.
- If Goodreads starts blocking, the run pauses (2 minutes, then 5, then 10) and carries on. The progress window shows when it will resume.
- If it's still blocked after the last pause, the remaining Goodreads notes are listed as skipped. Run the bulk update again later for those.
- Bulk runs never fall back to a search result's basic info. A book is either fetched in full or skipped.

Creating or updating a single note is unchanged.

### Bulk match by search (notes without a source link)

Command **Bulk match by search (notes without a source link)…**, or right-click a folder → *Bulk match media notes by search*. This is for notes with no link, or a link to a site the plugin doesn't read (RAWG, Steam, StoryGraph…):

1. Notes are picked by their **tags** (*Settings → Matching*, e.g. `myGaming: game`, `novel: book`), skipping notes with any *skip* tag (default `fanfic, hgame`).
2. Steam and RAWG links are matched to IGDB exactly. Everything else is searched by file name:
   - `(2021)` is used as a year hint, and any other `(…)` part is dropped;
   - for books, `Title by Author` is split and the author is checked too;
   - if a search finds nothing, it's tried again without accents and with only the part before ` - ` / `:`.
3. Each match gets a label: **exact** (Steam/RAWG), **sure** (same title, and the year/author agree), **probably** (several equally good results, or a near-identical title), **unsure** (year or author disagree). Exact and sure matches are ticked automatically; you can include *probably* too.
4. **Review:** each note shows what it matched. **Change…** picks a different match; notes without a match can be searched by hand.
5. **Apply:** the new link replaces the old `source`, and empty properties are filled.

### Matching settings

- **Tags → media type:** one `tag: type` per line. The first line that matches wins, so put `anime` before `tvseries`.
- **Skip notes tagged:** comma-separated.
- **Tick matches automatically:** exact and sure, or also probable.

### Status

Your own status property (default `mediaStatus`, set in *Settings → Status*):
- **Default status per media type:** chosen in each type's settings from the values your notes already use, e.g. movies `completed` and books `waiting`. It's written as a one-item list, replacing the template's value.
- **Pick the status when creating a note** (on by default): the last step shows all known statuses as buttons, with the default selected.
- **Other status values:** values to offer besides the ones already in your notes.
- **Updates** never change the status.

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

Each media type has its own template file: `movie.md`, `tv.md`, `anime.md`, `manga.md`, `game.md`, `book.md`. Missing files are created from the built-in defaults the first time they're needed, or with **Move / create templates** in settings.

**Where they live:**
- *Settings → Template folder* is shared by every media type (default `Templates/Media Clipper`).
- *Settings → Media types → (type) → Template folder* overrides it for one type. Leave it empty to use the shared folder.
- **Changing a folder moves your templates.** This happens the next time a template is needed, or right away with **Move / create templates**. If the new folder already has a template for that type, that one is used and the old file stays where it is.

The syntax follows the Obsidian Web Clipper:

```
{{title}}                       variable
{{genres|join:", "}}            filters, with arguments
{{authors[0]}}  {{a.b}}         index / property
{% if episodes %}…{% else %}…{% endif %}
{% for g in genres %}- {{g}}
{% endfor %}
```

**Frontmatter keeps real types.** Quote variables in frontmatter: `genre: "{{genres}}"`. Unquoted `{{…}}` isn't valid YAML, and Obsidian's Properties view rewrites it into `"{ genres }":` lines. The plugin repairs and quotes such lines automatically when it loads a template, and tells you when it does. When a property value is a single `{{expression}}`, its type is kept: lists stay YAML lists and numbers stay numbers. Empty values become empty properties.

**Filters:** `join` `split` `first` `last` `slice` `length` `unique` `list` `numbered` `wikilink` `link` `image` `tag` `wrap` `trim` `lower` `upper` `capitalize` `title` `replace` (with `"/regex/flags"` support) `truncate` `safe_name` `strip_tags` `markdown` `blockquote` `callout` `default` `string` `number` `round` `calc` `date`.

### Variables

Available for every type: `title` `year` `releaseDate` `description` `genres` `allGenres` `cover` `coverUrl` `url` `id` `mediaType` `mediaLabel` `provider` `date` `today` `time`

- `genres` is what you ticked in the genre picker, and `allGenres` is everything the source returned.
- With cover downloading on, `cover` is a `[[wikilink]]` to the downloaded file and `coverPath` is its path. `coverUrl` is always the online link.

| Type | Extra variables |
|---|---|
| Movie (TMDB) | `originalTitle` `tagline` `runtime` `directors` `writers` `cast` `studios` `countries` `language` `collection` `seriesName` (collection without " Collection") `status` `tmdbRating` `imdbId` `backdrop` |
| TV (TMDB) | as movie, plus `seasons` `episodes` (total episodes; the default TV template puts it in `ChapterLength`, like anime) `creators` `networks` `endDate` `lastAirDate` |
| Anime / manga (AniList) | `titleEnglish` `titleRomaji` `titleNative` `synonyms` `startDate` `endDate` `status` `format` `source` `country` `season` `seasonYear` `episodes` `episodeDuration` `chapters` `volumes` `studios` `authors` `artists` `staff` `tagsAnilist` `averageScore` `idMal` `isAdult` `banner` |
| Game (IGDB) | `developer` `publisher` (see setting) `developers` `publishers` `platforms` `themes` `gameModes` `perspectives` `franchises` `series` `franchise` (first franchise, else series) `storyline` `gameType` `steamAppId` `sgdbId` `igdbRating` `criticRating` `coverIgdb` |
| Book (Goodreads) | `author` `authors` `contributors` `titleComplete` `originalTitle` `pages` `format` `publisher` `isbn` `isbn13` `asin` `language` `editionDate` `series` `seriesPosition` `allSeries` `goodreadsRating` `ratingsCount` `awards` `characters` `places` |

`{{originTag}}` (AniList) is a tag for the country of origin, set in *Settings → AniList: tag by country*: by default `manhwa` for Korea and `manhua` for China, Taiwan and Hong Kong, and empty otherwise. The default manga template adds it to `tags`. When updating, missing tags are offered ticked, since tags are only ever added, never removed.

AniList has no "Adult" genre; adult entries carry a flag (`{{isAdult}}`). With *Settings → AniList: add an "Adult" genre* (on by default), flagged entries get `Adult` added to `genres`. Adult entries only appear in search with *Include adult results* on.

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

### Testing the phone layout (desktop)

Obsidian is Electron, so a **second, separate** Obsidian window can be driven from a script:
1. Make a throwaway test vault with the plugin (`main.js`, `manifest.json`, `styles.css`, a `data.json`) and a few notes.
2. Start Obsidian with its own profile and remote debugging:
   `obsidian --user-data-dir=/tmp/mc-profile --remote-debugging-port=9333`
   Put an `obsidian.json` in that profile listing the test vault with `"open": true`.
3. Drive it with `test/cdp.mjs`:
   - `node test/cdp.mjs eval "app.emulateMobile(true)"` switches to mobile mode (this reloads the app);
   - `node test/cdp.mjs viewport 390 844` sets a phone-sized screen;
   - `node test/cdp.mjs eval "app.commands.executeCommandById('media-clipper:new-media-note')"` runs a command;
   - `node test/cdp.mjs shot out.png` takes a screenshot.

This catches layout problems. Real-device behaviour (network requests and touch) still needs a phone; BRAT works on mobile.

Releases are built by GitHub Actions when a version tag is pushed. Bump `manifest.json`, `package.json` and `versions.json`, then `git tag x.y.z && git push --tags`.
