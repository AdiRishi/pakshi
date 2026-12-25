import { expect, it } from "vitest";

import { wordsOnly } from "../../src/runtime/index.ts";
import { meaningInMemory } from "../meaning.ts";
import { openSite, siteOf, text } from "../site.ts";

const archive = siteOf(
  {
    talks: { title: text, transcript: { kind: "transcript", private: true } },
    essays: { title: text, body: text },
  },
  { search: { talks: ["title", "transcript"], essays: ["title", "body"] } },
);
const subtitles = (...lines: readonly string[]) =>
  new File(
    [
      lines
        .map(
          (line, index) =>
            `${index + 1}\n00:${String(index).padStart(2, "0")}:10,500 --> 00:59:00,000\n${line}`,
        )
        .join("\n\n"),
    ],
    "talk.srt",
  );
const long = (sentence: string) => `${sentence} ${"This goes on for a while. ".repeat(10)}`;
const titles = (found: Awaited<ReturnType<Awaited<ReturnType<typeof openSite>>["find"]>>) =>
  found.map(({ entry }) => entry.title);

it("finds a talk at the second that answers a question, without showing private words", async () => {
  const site = await openSite(archive, meaningInMemory());
  await site.publish("talks", {
    title: "An evening in May",
    transcript: subtitles(
      long("Good evening, everyone."),
      long("When you forgive, you are light."),
    ),
  });
  await site.publish("essays", { title: "On rage", body: "It burns whoever holds it." });
  await site.settle();

  const [first, ...others] = await site.find("How do I release the past?");
  expect(others).toEqual([]);
  expect(first).toMatchObject({
    collection: "talks",
    entry: { title: "An evening in May" },
    passage: { text: null, field: "transcript", at: 70.5 },
  });
  expect(first?.entry).not.toHaveProperty("transcript");
  expect(await site.find("Which laptop should I buy?")).toEqual([]);
});

it("finds what is published now, and nothing else", async () => {
  const site = await openSite(archive, meaningInMemory());
  const rain = await site.publish("essays", { title: "Rain", body: "It fell all night." });
  const bed = await site.publish("essays", { title: "Early to bed", body: "Put the phone away." });
  await site.settle();
  expect(titles(await site.find("tired"))).toEqual(["Early to bed"]);

  await site.unpublish("essays", rain);
  await site.publish("essays", { body: "Rage keeps you awake." }, { id: bed });
  // The index still knows the old text here, and the withdrawn entry must not show.
  expect(await site.find("water")).toEqual([]);
  await site.settle();
  expect((await site.find("furious"))[0]?.passage.text).toBe("Rage keeps you awake.");

  await site.delete("essays", bed);
  await site.settle();
  expect(await site.find("furious")).toEqual([]);
});

it("doesn't let one long talk hide the other entries", async () => {
  const site = await openSite(archive, meaningInMemory());
  await site.publish("talks", {
    title: "Three hours",
    transcript: subtitles(...Array.from({ length: 110 }, (_, index) => long(`Forgive ${index}.`))),
  });
  // They say it less clearly, so all passages of the talk are closer.
  for (const title of ["One", "Two", "Three"])
    await site.publish("essays", { title, body: "Let go of rage." });
  await site.settle();
  expect(titles(await site.find("release"))).toEqual(["Three hours", "One", "Two", "Three"]);
  expect(await site.find("release", { limit: 2 })).toHaveLength(2);
  expect(titles(await site.find("release", { in: ["essays"] }))).toHaveLength(3);
});

it("looks in the language of the visitor, also for words without spaces or accents", async () => {
  const body = { ...text, translated: true } as const;
  const site = await openSite(
    siteOf(
      { pages: { body } },
      { languages: ["fr", "hi", "ja", "th"], search: { pages: ["body"] } },
    ),
    wordsOnly,
  );
  const id = await site.publish(
    "pages",
    { body: "L’été, l’eau reste fraîche." },
    { language: "fr" },
  );
  await site.publish("pages", { body: "कुएँ का पानी साफ़ है।" }, { id, language: "hi" });
  const library = "東京都の図書館に行きます。本を借ります。";
  await site.publish("pages", { body: library }, { id, language: "ja" });
  await site.publish("pages", { body: "Ma sœur aime la Straße." }, { language: "fr" });
  await site.publish("pages", { body: "น้ำสะอาดและอาหารอร่อย" }, { id, language: "th" });
  await site.settle();
  const passage = async (words: string, language: string) =>
    (await site.find(words, { language }))[0]?.passage.text;
  expect(await passage("ete fraiche", "fr")).toBe("L’été, l’eau reste fraîche.");
  expect(await passage("साफ पानी", "hi")).toBe("कुएँ का पानी साफ़ है।");
  expect(await passage("図書館", "ja")).toBe(library);
  expect(await passage("soeur strasse", "fr")).toBe("Ma sœur aime la Straße.");
  expect(await passage("สะอาด", "th")).toBe("น้ำสะอาดและอาหารอร่อย");
  expect(await passage("図書館", "fr")).toBeUndefined();
});

it("indexes what was there before a release adds it to the search", async () => {
  const chapters = {
    kind: "list",
    fields: { heading: text, notes: { ...text, private: true } },
  } as const;
  const collections = { books: { title: text, chapters }, essays: { title: text } };
  const site = await openSite(siteOf(collections, { search: { essays: ["title"] } }), wordsOnly);
  await site.publish("books", {
    title: "A garden",
    chapters: [{ heading: "Marigolds", notes: "Secret nettles" }],
  });
  await site.settle();
  const search = { books: ["title", "chapters"] };
  await site.release(siteOf(collections, { search }));
  await site.settle();
  expect((await site.find("marigolds"))[0]?.passage).toEqual({
    text: "Marigolds",
    field: "chapters",
    at: null,
  });
  expect(await site.find("nettles")).toEqual([]);
});

it.each([
  ["by meaning", meaningInMemory()],
  ["by words", wordsOnly],
])("finds what is most like an entry, %s", async (_, meaning) => {
  const site = await openSite(archive, meaning);
  const id = await site.publish("essays", { title: "Rain", body: "Heavy rain fills the tank." });
  await site.publish("essays", { title: "A tank", body: "It keeps the water from heavy rain." });
  await site.publish("essays", { title: "Bed", body: "Put your phone away at nine." });
  await site.settle();
  expect(titles(await site.like("essays", id))).toEqual(["A tank"]);
});
