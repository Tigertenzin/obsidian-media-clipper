import { MediaType } from "../types";

/**
 * Built-in templates, based on the Web Clipper templates this plugin replaces.
 * They're written to the template folder the first time they're needed, then
 * the files in the vault are what gets used.
 */
export const DEFAULT_TEMPLATES: Record<MediaType, string> = {
	movie: `---
reviewDate:
startedDate:
rating:
tags: [review, movie]
cover: "{{cover}}"
mediaStatus: [completed]
genre: "{{genres}}"
publish_date: "{{year}}"
source: "{{url}}"
seriesName: "{{seriesName}}"
---
# {{title}}

## Synopsis:

{{description}}

{{url}}

## Thoughts

`,

	tv: `---
reviewDate:
startedDate:
rating:
tags: [review, tvseries]
cover: "{{cover}}"
mediaStatus: [completed]
genre: "{{genres}}"
publish_date: "{{year}}"
source: "{{url}}"
episodeProgress:
ChapterLength: "{{episodes}}"
---
# {{title}}

## Synopsis:

{{description}}

{{url}}

## Thoughts

`,

	anime: `---
reviewDate:
startedDate:
tags: [review, anime, '{% if format == "Movie" %}movie{% else %}tvseries{% endif %}']
rating:
episodeProgress:
cover: "{{cover}}"
mediaStatus: [waiting]
genre: "{{genres}}"
source: "{{url}}"
seriesStartDate: "{{startDate}}"
seriesEndDate: "{{endDate}}"
ChapterLength: "{{episodes}}"
PublicationStatus: "{{status}}"
---
# {{title}}

## Synopsis:

{{description}}

{{url}}

## Thoughts

`,

	manga: `---
reviewDate:
startedDate:
tags: [review, manga, "{{originTag}}"]
rating:
ChapterProgress:
cover: "{{cover}}"
mediaStatus: [waiting]
genre: "{{genres}}"
source: "{{url}}"
seriesStartDate: "{{startDate}}"
seriesEndDate: "{{endDate}}"
ChapterLength: "{{chapters}}"
PublicationStatus: "{{status}}"
---
# {{title}}

## Synopsis:

{{description}}

{{url}}

## Thoughts

`,

	game: `---
reviewDate:
startedDate:
rating:
timePlayed:
tags: [review, myGaming]
mediaStatus: [waiting]
cover: "{{cover}}"
genre: "{{genres}}"
developer: "{{developer}}"
publisher: "{{publisher}}"
releaseDate: "{{releaseDate}}"
source: "{{url}}"
publish_date: "{{year}}"
seriesName: "{{franchise}}"
---
# {{title}}

## Synopsis

{{description}}

## Thoughts

`,

	book: `---
tags: [review, novel]
reviewDate:
startedDate:
rating:
progress:
cover: "{{cover}}"
mediaStatus: [waiting]
genre: "{{genres}}"
publish_date: "{{year}}"
total_pages: "{{pages}}"
source: "{{url}}"
---
# {{title}} by {{author}}

## Synopsis:

{{description}}

{{url}}

## Thoughts

`,
};
