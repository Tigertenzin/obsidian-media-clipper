// Unit tests for name parsing and match scoring (run from unit.ts).
import assert from "node:assert/strict";
import { inferType, knownLink, nameHints, parseTagList, parseTagMap, pickBest, queryVariants, similarity } from "../src/match";
import { SearchResult } from "../src/types";

export function matchTests(t: (name: string, fn: () => void) => void) {
	const map = parseTagMap("anime: anime\nmanga: manga\nmyGaming: game\nnovel: book\nmovie: movie\ntvseries: tv");
	t("tag map: first match wins", () => {
		assert.equal(inferType({ tags: ["review", "anime", "tvseries"] }, map), "anime");
		assert.equal(inferType({ tags: ["review", "tvseries"] }, map), "tv");
		assert.equal(inferType({ tags: "review, mygaming" }, map), "game");
		assert.equal(inferType({ tags: ["review", "hgame"] }, map), null);
		assert.equal(inferType({ tags: ["review", "novel", "fanfic"] }, map, parseTagList("fanfic, hgame")), null);
	});
	t("name hints", () => {
		assert.deepEqual(nameHints("The Suicide Squad (2021)", "movie"), { query: "The Suicide Squad", year: "2021", author: undefined });
		assert.deepEqual(nameHints("The Fifth Season (The Broken Earth, 1) by N.K. Jemisin", "book"), {
			query: "The Fifth Season",
			year: undefined,
			author: "N.K. Jemisin",
		});
		assert.deepEqual(nameHints("Gachiakuta (Anime)", "anime", { seriesStartDate: "2025-07-06" }), { query: "Gachiakuta", year: "2025", author: undefined });
	});
	t("similarity", () => {
		assert.equal(similarity("Pokémon Black Version", "Pokemon Black Version"), 1);
		assert.equal(similarity("The Witcher 3", "Witcher 3"), 1);
		assert.ok(similarity("Captain America - Brave New World", "Captain America: Brave New World") === 1);
	});
	const r = (title: string, year?: string, extra: Partial<SearchResult> = {}): SearchResult => ({ provider: "tmdb", mediaType: "movie", id: title + year, title, year, ...extra });
	t("pickBest: exact title + year → high", () => {
		const m = pickBest([r("Dune", "1984"), r("Dune", "2021"), r("Dune: Part Two", "2024")], { query: "Dune", year: "2021" });
		assert.equal(m?.result.year, "2021");
		assert.equal(m?.confidence, "high");
	});
	t("pickBest: same title, no year → ambiguous", () => {
		const m = pickBest([r("Dune", "1984"), r("Dune", "2021")], { query: "Dune" });
		assert.equal(m?.confidence, "medium");
	});
	t("query variants", () => {
		assert.deepEqual(queryVariants({ query: "Pokémon Legends: Z-A" }, "game"), ["Pokémon Legends: Z-A", "Pokemon Legends: Z-A", "Pokemon Legends"]);
		assert.deepEqual(queryVariants({ query: "The Duke", author: "Anna Cowan" }, "book"), ["The Duke", "The Duke Anna Cowan"]);
		assert.deepEqual(queryVariants({ query: "Boy’s Abyss" }, "manga"), ["Boy's Abyss"]);
	});
	t("pickBest: wrong author → not high", () => {
		const m = pickBest([r("Atmosphere", undefined, { creator: "Someone Else" })], { query: "Atmosphere", author: "Taylor Jenkins Reid" });
		assert.notEqual(m?.confidence, "high");
	});
	t("pickBest: alt titles count", () => {
		const m = pickBest([r("Frieren: Beyond Journey's End", "2023", { altTitles: ["Sousou no Frieren"] })], { query: "Sousou no Frieren" });
		assert.equal(m?.confidence, "high");
	});
	t("known links", () => {
		assert.deepEqual(knownLink("https://store.steampowered.com/app/1313140/Cult_of_the_Lamb/"), { kind: "steam", appId: "1313140" });
		assert.deepEqual(knownLink("https://rawg.io/games/metroid-fusion"), { kind: "rawg", slug: "metroid-fusion" });
		assert.equal(knownLink("https://app.thestorygraph.com/books/x"), null);
	});
}
