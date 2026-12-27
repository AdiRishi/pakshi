import type { FieldDefinition } from "@repo/definition";
import { afterEach, expect, it, vi } from "vitest";

import { wordsOnly } from "../../src/runtime.ts";
import { meaningInMemory } from "../meaning.ts";
import { openSite, siteOf, text } from "../site.ts";

afterEach(() => vi.useRealTimers());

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
  expect(await site.find("forgive", { visitor: true })).toEqual([]);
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
  await site.draft("essays", { title: "Late nights", body: "Caffeine delays sleep." }, { id: bed });
  await site.settle();

  expect(await site.find("furious", { visitor: true })).toMatchObject([
    {
      entry: { title: "Early to bed", body: "Rage keeps you awake." },
      passage: { text: "Rage keeps you awake." },
    },
  ]);
  expect(await site.find("caffeine", { visitor: true })).toEqual([]);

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
  const [first, ...others] = titles(await site.find("release"));
  expect(first).toBe("Three hours");
  expect(new Set(others)).toEqual(new Set(["One", "Two", "Three"]));
  expect(await site.find("release", { limit: 2 })).toHaveLength(2);
  expect(titles(await site.find("release", { in: ["essays"] }))).toHaveLength(3);
});

it("looks in the language of the visitor, also for words without spaces or accents", async () => {
  const body = { ...text, translated: true } as const;
  const site = await openSite(
    siteOf(
      { pages: { body } },
      { languages: ["fr", "hi", "ja", "th", "ar", "tr"], search: { pages: ["body"] } },
    ),
    wordsOnly,
  );
  const id = await site.publish(
    "pages",
    { body: "L’été, l’eau reste fraîche." },
    { language: "fr" },
  );
  await site.publish("pages", { body: "कुएँ का पानी साफ़ है।" }, { id, language: "hi" });
  await site.publish("pages", { body: "عَلَم" }, { id, language: "ar" });
  await site.publish("pages", { body: "İstanbul Işık" }, { id, language: "tr" });
  const library = "東京都の図書館に行きます。本を借ります。";
  await site.publish("pages", { body: library }, { id, language: "ja" });
  await site.publish("pages", { body: "Ma sœur aime la Straße." }, { language: "fr" });
  await site.publish("pages", { body: "น้ำสะอาดและอาหารอร่อย" }, { id, language: "th" });
  await site.settle();
  const passage = async (words: string, language: string) =>
    (await site.find(words, { languages: [language] }))[0]?.passage.text;
  expect(await passage("عَلَم", "ar")).toBe("عَلَم");
  expect(await passage("عِلْم", "ar")).toBeUndefined();
  expect(await passage("पनी", "hi")).toBeUndefined();
  expect(await passage("istanbul isik", "tr")).toBe("İstanbul Işık");
  expect(await passage("ete fraiche", "fr")).toBe("L’été, l’eau reste fraîche.");
  expect(await passage("साफ पानी", "hi")).toBe("कुएँ का पानी साफ़ है।");
  expect(await passage("図書館", "ja")).toBe(library);
  expect(await passage("soeur strasse", "fr")).toBe("Ma sœur aime la Straße.");
  expect(await passage("สะอาด", "th")).toBe("น้ำสะอาดและอาหารอร่อย");
  expect(await passage("図書館", "fr")).toBeUndefined();
});

it("looks in several languages at once, and shows each entry in the one that answers best", async () => {
  const body = { ...text, translated: true } as const;
  const site = await openSite(
    siteOf({ pages: { body } }, { languages: ["en", "fr"], search: { pages: ["body"] } }),
    meaningInMemory(),
  );
  const both = await site.publish("pages", { body: "Rain." });
  await site.publish("pages", { body: "Pluie et rage." }, { id: both, language: "fr" });
  await site.publish("pages", { body: "Water, sleep and rage." });
  await site.publish("pages", { body: "De l’eau." }, { language: "fr" });
  await site.settle();
  const ask = async () =>
    (await site.find("water", { languages: ["fr", "en"] })).map(
      ({ language, passage }) => [passage.text ?? "", language] as const,
    );
  const others = { "De l’eau.": "fr", "Water, sleep and rage.": "en" };
  const found = await ask();
  expect(found.at(-1)).toEqual(["Water, sleep and rage.", "en"]);
  expect(Object.fromEntries(found)).toEqual({ "Rain.": "en", ...others });

  await site.unpublish("pages", both);
  expect(Object.fromEntries(await ask())).toEqual({ "Pluie et rage.": "fr", ...others });
});

it("finds an entry by the words in the site's own blocks inside a text", async () => {
  const lines: FieldDefinition = { kind: "list", fields: { fact: text } };
  const body: FieldDefinition = { kind: "richText", blocks: { facts: { title: text, lines } } };
  const site = await openSite(
    siteOf({ stories: { body } }, { search: { stories: ["body"] } }),
    wordsOnly,
  );
  const values = { title: "Who paid", lines: [{ id: "a", fact: "The harbour board" }] };
  const document = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "A new quay." }] },
      { type: "block", attrs: { id: "b", block: "facts", values } },
    ],
  };
  await site.publish("stories", { body: { $text: { document, plain: "" } } });
  await site.settle();
  expect((await site.find("harbour board"))[0]?.passage.text).toContain("The harbour board");
  expect(await site.find("quay")).toHaveLength(1);
});

it("shows only words that visitors can read now", async () => {
  const bookOf = (notes: FieldDefinition) =>
    siteOf(
      { books: { title: text, chapters: { kind: "list", fields: { heading: text, notes } } } },
      { search: { books: ["title", "chapters"] } },
    );
  const site = await openSite(bookOf(text), meaningInMemory());
  await site.publish("books", {
    title: "A garden",
    chapters: [{ heading: "Marigolds", notes: "Code is 4711" }],
  });
  await site.settle();
  expect((await site.find("marigolds"))[0]?.passage.text).toBe("Marigolds Code is 4711");

  await site.release(bookOf({ kind: "text", private: true }));
  expect(await site.find("marigolds")).toEqual([]);
  await site.settle();
  expect((await site.find("marigolds"))[0]?.passage.text).toBe("Marigolds");
  expect(await site.find("4711")).toEqual([]);
});

it("follows an edit while Workers AI fails, and learns what it means later", async () => {
  const meaning = meaningInMemory();
  const site = await openSite(archive, meaning);
  const id = await site.publish("essays", { title: "Rain", body: "Call Asha on 5551234." });
  await site.settle();

  meaning.fail();
  await site.publish("essays", { title: "Furious", body: "Write to us instead." }, { id });
  expect(await site.find("5551234")).toEqual([]);
  await site.settle();
  expect((await site.find("write"))[0]?.passage.text).toBe("Write to us instead.");

  // By now the queue has given the job up.
  meaning.recover();
  expect(await site.find("rage")).toEqual([]);
  await site.checkHourly();
  await site.settle();
  expect(titles(await site.find("rage"))).toEqual(["Furious"]);
  expect(await site.find("water")).toEqual([]);

  meaning.loseEverything();
  await site.checkHourly();
  await site.settle();
  expect(titles(await site.find("rage"))).toEqual(["Furious"]);
});

it("is right again after a release that searched less, or nothing", async () => {
  const site = await openSite(archive, wordsOnly);
  await site.publish("talks", { title: "Marigolds", transcript: subtitles("Good evening.") });
  const changed = await site.publish("essays", { title: "Secret nettles", body: "None." });
  await site.settle();

  // Somebody rolls back before the index is made, at any moment.
  for (const jobs of [0, 1, 2]) {
    await site.release({ ...archive, search: { essays: ["title"] } });
    for (let done = 0; done < jobs; done += 1) await site.work();
    await site.release(archive);
    await site.settle();
    expect(titles(await site.find("marigolds")), `after ${jobs} jobs`).toEqual(["Marigolds"]);
  }

  const { search: _, ...withoutSearch } = archive;
  await site.release(withoutSearch);
  await site.settle();
  await site.publish("essays", { title: "Public roses", body: "None." }, { id: changed });
  await site.publish("essays", { title: "New tulips", body: "None." });
  await site.settle();
  await site.release(archive);
  await site.settle();
  expect(titles(await site.find("nettles"))).toEqual([]);
  expect(titles(await site.find("roses"))).toEqual(["Public roses"]);
  expect(titles(await site.find("tulips"))).toEqual(["New tulips"]);
});

it("has nothing to do for a site that never had a search", async () => {
  const { search: _, ...withoutSearch } = archive;
  const site = await openSite(withoutSearch, wordsOnly);
  await expect(site.checkHourly()).resolves.toBeUndefined();
});

it("empties the index once no release that searched can come back", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const site = await openSite(archive, wordsOnly);
  await site.publish("essays", { title: "Secret nettles", body: "None." });
  await site.settle();
  const { search: _, ...withoutSearch } = archive;
  vi.setSystemTime(new Date("2027-01-02T00:00:00Z"));
  await site.release(withoutSearch);
  const nightly = async (time: string) => {
    vi.setSystemTime(new Date(time));
    await site.tidy();
    await site.checkHourly();
    await site.settle();
    return site.passages();
  };
  expect(await nightly("2027-01-30T04:00:00Z")).not.toEqual([]);
  expect(await nightly("2027-02-02T04:00:00Z")).toEqual([]);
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
