import type { FieldDefinition } from "@repo/definition";
import { expect, it } from "vitest";

import { instanceInMemory } from "../instance.ts";
import { openSite, siteOf, text } from "../site.ts";

const archive = siteOf(
  {
    talks: { title: text, transcript: { kind: "transcript", private: true } },
    essays: { title: text, body: text },
  },
  {
    search: {
      talks: { title: "both", transcript: "fullText" },
      essays: { title: "both", body: "both" },
    },
  },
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

const members = {
  ...archive,
  pages: { signIn: "/sign-in" },
  accounts: { join: "app", signInWith: [], fields: {} },
} as const;

it("revokes private transcript matches for one reader without removing another reader's access", async () => {
  const instance = instanceInMemory();
  const site = await openSite(members, instance);
  const id = await site.publish("talks", {
    title: "An evening in May",
    transcript: subtitles(
      long("Good evening, everyone."),
      long("When you forgive, you are light."),
    ),
  });
  await site.settle();
  expect(instance.texts()).toEqual(["An evening in May"]);
  const reader = { session: await site.reader("ravi") };
  const other = { session: await site.reader("mira") };
  await site.give(reader.session, id);
  expect(await site.find("forgive", other)).toEqual([]);
  const [first] = await site.find("forgive", reader);
  expect(first).toMatchObject({
    collection: "talks",
    entry: { title: "An evening in May" },
    passage: { text: null, field: "transcript", at: 70.5 },
  });
  expect(first?.entry).not.toHaveProperty("transcript");
  expect(await site.find("forgive", { visitor: true })).toEqual([]);
  await site.give(other.session, id);
  await site.revoke(reader.session, id);
  expect(await site.find("forgive", reader)).toEqual([]);
  expect(await site.find("forgive", other)).toEqual([first]);
});

it("uses only public words to suggest related reading to a member with transcript access", async () => {
  const instance = instanceInMemory((query, text) =>
    query.includes("Rain") && text === "Umbrellas" ? 0.91 : 0,
  );
  const queries: string[] = [];
  const site = await openSite(members, {
    ...instance,
    async search(input) {
      queries.push(input.query ?? "");
      return instance.search(input);
    },
  });
  const id = await site.publish("talks", {
    title: "Rain",
    transcript: subtitles("Secret address"),
  });
  await site.publish("essays", { title: "Umbrellas", body: "Stay dry" });
  const session = await site.reader("ravi");
  await site.give(session, id);
  await site.settle();
  expect(titles(await site.like("talks", id, { session }))).toEqual(["Umbrellas"]);
  expect(queries.join(" ")).not.toContain("Secret address");
  expect(instance.ingested.toSorted()).toEqual(["Rain", "Stay dry", "Umbrellas"]);
});

it("uses a retimed cue even when AI Search still returns the old second", async () => {
  const instance = instanceInMemory((_, text) => (text.includes("forgive") ? 0.9 : 0));
  const site = await openSite(
    siteOf(
      { talks: { transcript: { kind: "transcript" } } },
      { search: { talks: { transcript: "both" } } },
    ),
    instance,
    { useTestClock: true },
  );
  const id = await site.publish("talks", {
    transcript: subtitles(long("Greetings."), long("Please forgive.")),
  });
  await site.settle();
  expect((await site.find("mercy"))[0]?.passage.at).toBe(70.5);
  instance.delay();
  await site.publish("talks", { transcript: subtitles(long("Please forgive.")) }, { id });
  await site.settle();
  expect(await site.find("mercy")).toEqual([]);
  expect((await site.find("forgive"))[0]?.passage.at).toBe(10.5);
  instance.catchUp();
  await site.elapse(30_000);
  expect((await site.find("mercy"))[0]?.passage.at).toBe(10.5);
});

it("finds what is published now, and nothing else", async () => {
  const instance = instanceInMemory((query, text) => {
    if (query === "tired" && text === "Put the phone away.") return 0.94;
    if (query === "water" && text === "Rain") return 0.92;
    if (query === "furious" && text.startsWith("Rage")) return 0.87;
    return 0;
  });
  const site = await openSite(archive, instance, { useTestClock: true });
  const rain = await site.publish("essays", { title: "Rain", body: "It fell all night." });
  const bed = await site.publish("essays", { title: "Early to bed", body: "Put the phone away." });
  await site.settle();
  expect(titles(await site.find("tired"))).toEqual(["Early to bed"]);

  instance.delay();
  await site.unpublish("essays", rain);
  await site.publish("essays", { body: "Rage keeps you awake." }, { id: bed });
  expect(await site.find("tired")).toEqual([]);
  expect(await site.find("phone", { visitor: true })).toEqual([]);
  expect(titles(await site.find("rage"))).toEqual(["Early to bed"]);
  expect(await site.find("water")).toEqual([]);
  await site.draft("essays", { title: "Late nights", body: "Caffeine delays sleep." }, { id: bed });
  await site.settle();

  expect(await site.find("furious")).toEqual([]);
  instance.catchUp();
  await site.elapse(30_000);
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
  expect(instance.texts()).toEqual([]);
});

it("doesn't let one long talk hide the other entries", async () => {
  const instance = instanceInMemory((_, text) =>
    text.startsWith("Forgive") ? 0.9 : text.startsWith("Let go") ? 0.8 : 0,
  );
  const site = await openSite(
    siteOf(
      {
        talks: { title: text, transcript: { kind: "transcript" } },
        essays: { title: text, body: text },
      },
      {
        search: {
          talks: { title: "both", transcript: "both" },
          essays: { title: "both", body: "both" },
        },
      },
    ),
    instance,
  );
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
      { languages: ["fr", "hi", "ja", "th", "ar", "tr"], search: { pages: { body: "both" } } },
    ),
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
    siteOf({ pages: { body } }, { languages: ["en", "fr"], search: { pages: { body: "both" } } }),
    instanceInMemory((_, text) =>
      text === "Rain." ? 0.98 : text.startsWith("Pluie") ? 0.8 : text === "De l’eau." ? 0.9 : 0,
    ),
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
  expect(found).toHaveLength(3);
  expect(Object.fromEntries(found)).toEqual({ "Rain.": "en", ...others });

  await site.unpublish("pages", both);
  expect(Object.fromEntries(await ask())).toEqual({ "Pluie et rage.": "fr", ...others });
});

it("finds an entry by the words in the site's own blocks inside a text", async () => {
  const lines: FieldDefinition = { kind: "list", fields: { fact: text } };
  const body: FieldDefinition = { kind: "richText", blocks: { facts: { title: text, lines } } };
  const site = await openSite(
    siteOf({ stories: { body } }, { search: { stories: { body: "both" } } }),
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
      { search: { books: { title: "both", chapters: "both" } } },
    );
  const site = await openSite(bookOf(text), instanceInMemory());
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

it("keeps local edits searchable during an AI Search outage and retries at night", async () => {
  const instance = instanceInMemory((query, text) =>
    query === "rage" && text === "Furious" ? 0.9 : 0,
  );
  const clock = { now: Date.parse("2027-01-01T03:00:00+05:30") };
  const site = await openSite(archive, instance, { outage: true, clock });
  await site.tick();
  const id = await site.publish("essays", { title: "Rain", body: "Call Asha on 5551234." });
  await site.settle();

  instance.fail();
  await site.publish("essays", { title: "Furious", body: "Write to us instead." }, { id });
  expect(await site.find("5551234")).toEqual([]);
  await site.settle();
  expect((await site.find("write"))[0]?.passage.text).toBe("Write to us instead.");

  instance.recover();
  expect(await site.find("rage")).toEqual([]);
  clock.now = Date.parse("2027-01-01T03:20:00+05:30");
  await site.tick();
  expect(titles(await site.find("rage"))).toEqual(["Furious"]);
  expect(instance.texts().sort()).toEqual(["Furious", "Write to us instead."]);
});

it("repairs partial index loss and rebuilds from current publication", async () => {
  const instance = instanceInMemory((query, text) =>
    query === "water" && text === "Rain" ? 0.9 : 0,
  );
  const site = await openSite(archive, instance, { twice: true });
  const id = await site.publish("essays", { title: "First", body: "Rain" });
  await site.settle();
  instance.lose("Rain");
  expect(await site.find("water")).toEqual([]);
  await site.nightly();
  await site.settle();
  expect(titles(await site.find("water"))).toEqual(["First"]);
  await site.draft("essays", { body: "Draft" }, { id });
  instance.lose("Rain");
  await site.rebuild();
  await site.settle();
  expect(instance.texts().sort()).toEqual(["First", "Rain"]);
  expect(titles(await site.find("water"))).toEqual(["First"]);
});

it("is right again after a release that searched less, or nothing", async () => {
  const site = await openSite(archive);
  await site.publish("talks", { title: "Marigolds", transcript: subtitles("Good evening.") });
  const changed = await site.publish("essays", { title: "Secret nettles", body: "None." });
  await site.settle();

  // Somebody rolls back before the index is made, at any moment.
  for (const jobs of [0, 1, 2]) {
    await site.release({ ...archive, search: { essays: { title: "both" } } });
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

it("withdraws the index when search is removed and republishes it on rollback", async () => {
  const instance = instanceInMemory();
  const site = await openSite(archive, instance);
  await site.publish("essays", { title: "Secret nettles", body: "None." });
  await site.settle();
  const { search: _, ...withoutSearch } = archive;
  await site.release(withoutSearch);
  await site.settle();
  expect(instance.texts()).toEqual([]);
  await site.release(archive);
  await site.settle();
  expect(instance.texts().sort()).toEqual(["None.", "Secret nettles"]);
  expect(titles(await site.find("nettles", { visitor: true }))).toEqual(["Secret nettles"]);
});

it("indexes what was there before a release adds it to the search", async () => {
  const chapters = {
    kind: "list",
    fields: { heading: text, notes: { ...text, private: true } },
  } as const;
  const collections = { books: { title: text, chapters }, essays: { title: text } };
  const instance = instanceInMemory();
  const site = await openSite(siteOf(collections), instance);
  await site.publish("books", {
    title: "A garden",
    chapters: [{ heading: "Marigolds", notes: "Secret nettles" }],
  });
  await site.settle();
  await site.publish("essays", { title: "Early spring" });
  await site.nightly();
  await site.settle();
  expect(instance.ingested).toEqual([]);
  await site.release(siteOf(collections, { search: { essays: { title: "both" } } }));
  await site.settle();
  expect(titles(await site.find("spring"))).toEqual(["Early spring"]);
  expect(await site.find("marigolds")).toEqual([]);
  const search = { books: { title: "both", chapters: "both" } } as const;
  await site.release(siteOf(collections, { search }));
  await site.settle();
  expect(instance.texts().sort()).toEqual(["A garden", "Marigolds"]);
  expect((await site.find("marigolds"))[0]?.passage).toEqual({
    text: "Marigolds",
    field: "chapters",
    at: null,
  });
  expect(await site.find("nettles")).toEqual([]);
});

it("keeps a lexical related article when AI Search only has weak candidates", async () => {
  const site = await openSite(
    archive,
    instanceInMemory(() => 0.05),
  );
  const id = await site.publish("essays", { title: "Marigold cultivation", body: "Grow in pots." });
  await site.publish("essays", { title: "Marigold planting", body: "Seeds in April." });
  await site.publish("essays", { title: "Rain", body: "Clouds." });
  await site.settle();
  expect(titles(await site.like("essays", id))).toEqual(["Marigold planting"]);
});

it("finds a replacement code immediately, without treating similar codes as equal", async () => {
  const site = await openSite(archive);
  const id = await site.publish("essays", { title: "WH-1000XM5", body: "Headphones" });
  await site.publish("essays", { title: "WH 1000XM5", body: "Spare case" });
  await site.settle();
  await site.publish("essays", { title: "WH-2200XM7" }, { id });
  expect(titles(await site.find("WH-2200XM7", { mode: "exact" }))).toEqual(["WH-2200XM7"]);
  expect(titles(await site.find(id, { mode: "exact" }))).toEqual(["WH-2200XM7"]);
  expect(await site.find("WH-1000XM5", { mode: "exact" })).toEqual([]);
});

it("applies current field filters before limiting search results", async () => {
  const site = await openSite(archive);
  await site.publish("essays", { title: "Marigold", body: "Pots" });
  const id = await site.publish("essays", { title: "Growing a marigold", body: "Garden" });
  await site.settle();
  const options = { in: ["essays"], where: { body: "Garden" }, limit: 1 };
  expect(titles(await site.find("marigold", options))).toEqual(["Growing a marigold"]);
  await site.publish("essays", { body: "Pots" }, { id });
  expect(await site.find("marigold", options)).toEqual([]);
});

const lectures = siteOf(
  { talks: { title: text, transcript: { kind: "transcript" }, series: text } },
  { search: { talks: { title: "both", transcript: "both" } } },
);
const spring = { visitor: true, in: ["talks"], where: { series: "Spring" } };
const lectureIndex = () =>
  instanceInMemory((query, text) => {
    if (query === "mercy") return text === "Let go" ? 0.9 : 0;
    if (text === "Moving on") return 0.95;
    if (text.startsWith("Forgive")) return 0.9;
    return text === "Let go" ? 0.8 : 0;
  });

async function publishLectures(site: Awaited<ReturnType<typeof openSite>>, firstSeries: string) {
  const first = await site.publish("talks", {
    title: "Moving on",
    series: firstSeries,
    transcript: subtitles("Introduction"),
  });
  await site.publish("talks", {
    title: "Long lecture",
    series: "Autumn",
    transcript: subtitles(...Array.from({ length: 55 }, (_, index) => long(`Forgive ${index}.`))),
  });
  await site.publish("talks", {
    title: "Let go",
    series: "Spring",
    transcript: subtitles("Welcome"),
  });
  await site.settle();
  return first;
}

it("finds a filtered semantic match behind a full page of excluded passages", async () => {
  const site = await openSite(lectures, lectureIndex());
  await publishLectures(site, "Autumn");
  expect(titles(await site.find("release", { ...spring, limit: 1 }))).toEqual(["Let go"]);
});

it.each([
  { reply: "fails", delay: null, expected: ["Moving on"] },
  { reply: "arrives after the deadline", delay: 1300, expected: ["Moving on"] },
  { reply: "arrives before the deadline", delay: 1100, expected: ["Moving on", "Let go"] },
])(
  "keeps the matching spring lectures when the next search page $reply",
  async ({ delay, expected }) => {
    const instance = lectureIndex();
    const site = await openSite(
      lectures,
      {
        ...instance,
        async search(input) {
          const latency = input.ai_search_options?.retrieval?.filters?.entry ? delay : 800;
          if (latency === null) throw new Error("AI Search unavailable");
          await site.elapse(latency);
          return instance.search(input);
        },
      },
      { useTestClock: true },
    );
    await publishLectures(site, "Spring");
    expect(titles(await site.find("release", { ...spring, limit: 2 }))).toEqual(expected);
  },
);

it("excludes a lecture moved out of the series while the next page fails", async () => {
  const instance = lectureIndex();
  const site = await openSite(lectures, {
    ...instance,
    async search(input) {
      if (input.ai_search_options?.retrieval?.filters?.entry) {
        await site.publish("talks", { series: "Autumn" }, { id });
        throw new Error("AI Search unavailable");
      }
      return instance.search(input);
    },
  });
  const id = await publishLectures(site, "Spring");
  expect(titles(await site.find("release", { ...spring, limit: 1 }))).toEqual(["Moving on"]);
  expect(await site.find("release", { ...spring, limit: 2 })).toEqual([]);
});

it("leaves the next visitor a search when the first page already meets the filtered limit", async () => {
  const instance = lectureIndex();
  let remaining = 2;
  const site = await openSite(lectures, {
    ...instance,
    async search(input) {
      if (!remaining) throw new Error("AI Search quota exceeded");
      remaining--;
      return instance.search(input);
    },
  });
  await publishLectures(site, "Spring");
  expect(titles(await site.find("release", { ...spring, limit: 1 }))).toEqual(["Moving on"]);
  expect(titles(await site.find("mercy", spring))).toEqual(["Let go"]);
});

it("checks hybrid results against the requested language, collection and current fields", async () => {
  const instance = instanceInMemory((_, text) => (text === "Cabin comfort" ? 0.84 : 0.96));
  const translated = { ...text, translated: true } as const;
  const definition = siteOf(
    {
      talks: { title: text },
      essays: { title: translated, body: translated },
    },
    {
      languages: ["en", "fr"],
      search: { talks: { title: "both" }, essays: { title: "both", body: "both" } },
    },
  );
  const site = await openSite(definition, {
    ...instance,
    async search(input) {
      const answer = await instance.search(input);
      const listed = await instance.items.list();
      return {
        ...answer,
        chunks: [
          ...listed.result.map((item) => ({
            item,
            id: item.id,
            score: 0.99,
            type: "text",
            text: "Outdated snippet",
          })),
          ...answer.chunks,
        ],
      };
    },
  });
  await site.publish("talks", { title: "Boarding" });
  await site.publish("essays", { title: "Vols", body: "Window" }, { language: "fr" });
  await site.publish("essays", { title: "Leg room", body: "Aisle" });
  const id = await site.publish("essays", { title: "Cabin comfort", body: "Window" });
  await site.settle();
  const scope = { visitor: true, in: ["essays"], where: { body: "Window" }, limit: 1 };
  expect(await site.find("overnight flights", scope)).toMatchObject([
    { entry: { title: "Cabin comfort" }, language: "en", passage: { text: "Cabin comfort" } },
  ]);
  await site.publish("essays", { body: "Aisle" }, { id });
  expect(await site.find("overnight flights", scope)).toEqual([]);
});

it("removes orphaned items when a fresh local index rebuilds against an older instance", async () => {
  const instance = instanceInMemory((_, text) => (text === "Rain" ? 0.9 : 0));
  const original = await openSite(archive, instance);
  await original.publish("essays", { title: "Rain", body: "Old address" });
  await original.settle();
  expect(titles(await original.find("water"))).toEqual(["Rain"]);

  const restored = await openSite(archive, instance);
  await restored.publish("essays", { title: "Sun", body: "Current address" });
  expect(await restored.find("water")).toEqual([]);
  await restored.settle();
  expect(instance.texts().sort()).toEqual(["Current address", "Sun"]);
});

it("stops suggesting related articles if the source goes offline during retrieval", async () => {
  const instance = instanceInMemory((query, text) =>
    query.includes("Rain") && text === "Umbrellas" ? 0.91 : 0,
  );
  let withdraw: (() => Promise<void>) | undefined;
  const site = await openSite(archive, {
    ...instance,
    async search(input) {
      const results = await instance.search(input);
      await withdraw?.();
      return results;
    },
  });
  const id = await site.publish("essays", { title: "Rain", body: "Wet weather" });
  await site.publish("essays", { title: "Umbrellas", body: "Stay dry" });
  await site.settle();
  expect(titles(await site.like("essays", id))).toEqual(["Umbrellas"]);
  withdraw = () => site.unpublish("essays", id);
  expect(await site.like("essays", id, { mode: "semantic", in: ["essays"] })).toEqual([]);
  expect(await site.like("essays", id)).toEqual([]);
  expect(await site.find("Rain", { mode: "exact" })).toEqual([]);
});

it("finds a public title even when a private transcript matches the same word better", async () => {
  const site = await openSite(archive);
  await site.publish("talks", {
    title: "A long walk through the marigold garden",
    transcript: subtitles("Marigold marigold marigold"),
  });
  expect(await site.find("marigold", { visitor: true })).toMatchObject([
    { passage: { field: "title", text: "A long walk through the marigold garden" } },
  ]);
});

it("keeps a public result when many private passages match the same code", async () => {
  const site = await openSite(
    siteOf(
      {
        notes: { title: text, memo: { kind: "text", private: true } },
      },
      { search: { notes: { title: "both", memo: "fullText" } } },
    ),
  );
  for (let index = 0; index < 51; index++)
    await site.publish("notes", { title: `Memo ${index}`, memo: "AB-2049" });
  await site.publish("notes", { title: "AB-2049", memo: "Confirmed" });
  await site.publish("notes", { title: "Where to find AB-2049", memo: "Confirmed" });
  expect(titles(await site.find("AB-2049", { visitor: true, mode: "exact" }))).toEqual(["AB-2049"]);
  expect(titles(await site.find("2049", { visitor: true }))).toContain("Where to find AB-2049");
});

it("sends one copy of each passage when a publication overlaps a backlog upload", async () => {
  const instance = instanceInMemory();
  const site = await openSite(
    siteOf({ stories: { title: text } }, { search: { stories: { title: "both" } } }),
    instance,
    { scheduled: true },
  );
  await site.settle();
  const titles = Array.from({ length: 45 }, (_, i) => `Chapter ${i}`);
  for (const title of titles) await site.publish("stories", { title });
  const upload = instance.holdNextUpload();
  await site.nightly();
  const first = site.work();
  await upload.started;
  await site.publish("stories", { title: "New arrival" });
  await Promise.all([first, site.work(upload.succeed)]);
  await site.settle();
  expect(instance.ingested.toSorted()).toEqual([...titles, "New arrival"].sort());
});

it("removes a late upload after its publication was withdrawn and keeps the replacement", async () => {
  const instance = instanceInMemory();
  const site = await openSite(archive, instance);
  await site.settle();
  const id = await site.publish("essays", { title: "Original", body: "Old address" });
  const upload = instance.holdNextUpload();
  const work = site.settle();
  await upload.started;
  await site.unpublish("essays", id);
  await site.publish("essays", { title: "Updated", body: "New address" }, { id });
  upload.succeed();
  await work;
  expect(instance.texts().toSorted()).toEqual(["New address", "Updated"]);
});

it.each([
  { job: "rebuild", count: 1 },
  { job: "continuation", count: 20 },
])("delivers a failed upload after staff replace a running $job", async ({ count }) => {
  const instance = instanceInMemory();
  const site = await openSite(
    siteOf({ stories: { title: text } }, { search: { stories: { title: "both" } } }),
    instance,
    { scheduled: true },
  );
  const titles = Array.from({ length: count }, (_, i) => `Chapter ${i}`);
  for (const title of titles) await site.publish("stories", { title });
  await site.settle();
  for (const title of titles) instance.lose(title);

  const rebuild = async () => {
    await site.rebuild();
    // With a full batch the upload belongs to the continuation.
    if (count === 20) await site.work();
  };
  const upload = instance.holdNextUpload();
  await rebuild();
  const first = site.work();
  await upload.started;
  await rebuild();
  await Promise.all([first, site.work(upload.fail)]);
  expect(instance.texts().toSorted()).toEqual(titles.sort());
});

const courses = siteOf(
  { courses: { code: text, title: text, summary: text, notes: text } },
  { search: { courses: { code: "fullText", title: "both", summary: "semantic" } } },
);

it("uses each index independently and combines results only for hybrid queries", async () => {
  const instance = instanceInMemory((query, text, retrieval) => {
    if (query === text && retrieval === "hybrid") return 1;
    return query === "ocean" && text === "Tides" ? 0.9 : 0;
  });
  const site = await openSite(courses, instance);
  await site.publish("courses", {
    code: "NAV-3",
    title: "Ocean safety",
    summary: "Sailing",
    notes: "Staff",
  });
  await site.publish("courses", {
    code: "NAV-4",
    title: "Currents",
    summary: "Tides",
    notes: "Staff",
  });
  await site.settle();
  expect(instance.texts().toSorted()).toEqual(["Currents", "Ocean safety", "Sailing", "Tides"]);
  expect(titles(await site.find("ocean", { mode: "fullText" }))).toEqual(["Ocean safety"]);
  expect(titles(await site.find("ocean", { mode: "semantic" }))).toEqual(["Currents"]);
  expect(titles(await site.find("ocean", { mode: "hybrid" }))).toEqual([
    "Ocean safety",
    "Currents",
  ]);
  expect(await site.find("Tides", { mode: "fullText" })).toEqual([]);
  expect(await site.find("Tides", { mode: "hybrid" })).toEqual([]);
  expect(await site.find("Staff", { mode: "hybrid" })).toEqual([]);
  expect(titles(await site.find("NAV-4", { mode: "exact" }))).toEqual(["Currents"]);
});

it("uses separate local and remote source text for related entries", async () => {
  const instance = instanceInMemory((query, text) =>
    query.includes("Sailing") &&
    query.includes("Ocean") &&
    !query.includes("Dinghy") &&
    !query.includes("Staff") &&
    text === "Tides"
      ? 0.9
      : 0,
  );
  const site = await openSite(courses, instance);
  const source = await site.publish("courses", {
    code: "Dinghy",
    title: "Sailing",
    summary: "Ocean",
    notes: "Staff",
  });
  await site.publish("courses", {
    code: "Dinghy",
    title: "Race",
    summary: "Speed",
    notes: "Private",
  });
  await site.publish("courses", {
    code: "NAV",
    title: "Currents",
    summary: "Tides",
    notes: "None",
  });
  await site.settle();
  expect(titles(await site.like("courses", source, { mode: "semantic" }))).toEqual(["Currents"]);
  expect(titles(await site.like("courses", source, { mode: "fullText" }))).toEqual(["Race"]);
  expect(titles(await site.like("courses", source, { mode: "hybrid" }))).toEqual([
    "Currents",
    "Race",
  ]);
});

it("withdraws remote passages when a release switches to local search", async () => {
  const instance = instanceInMemory();
  const site = await openSite(courses, instance);
  await site.publish("courses", {
    code: "Dinghy",
    title: "Currents",
    summary: "Tides",
    notes: "None",
  });
  await site.settle();
  expect(instance.texts().toSorted()).toEqual(["Currents", "Tides"]);
  await site.release({ ...courses, search: { courses: { summary: "fullText" } } });
  await site.settle();
  await site.rebuild();
  await site.settle();
  expect(instance.texts()).toEqual([]);
  expect(await site.find("Dinghy", { mode: "fullText" })).toEqual([]);
  expect(titles(await site.find("Tides", { mode: "fullText" }))).toEqual(["Currents"]);
});

it("checks cached passage IDs against current filters and publication for each reader", async () => {
  const instance = instanceInMemory((_, text) => (text === "Tides" ? 0.92 : 0));
  const site = await openSite(courses, instance);
  const id = await site.publish("courses", {
    code: "NAV",
    title: "Currents",
    summary: "Tides",
    notes: "Spring",
  });
  await site.settle();
  const query = (notes: string) =>
    site.find("ocean", {
      visitor: true,
      mode: "semantic",
      in: ["courses"],
      where: { notes },
    });
  expect(titles(await query("Spring"))).toEqual(["Currents"]);
  instance.fail();
  expect(await query("Autumn")).toEqual([]);
  await site.publish("courses", { title: "Waves", notes: "Autumn" }, { id });
  expect(await query("Spring")).toEqual([]);
  expect(titles(await query("Autumn"))).toEqual(["Waves"]);
  await site.unpublish("courses", id);
  expect(await query("Autumn")).toEqual([]);
});

it("stops sending a backlog when the live release makes the text local", async () => {
  const instance = instanceInMemory();
  const late: string[] = [];
  let switched = false;
  let switching: Promise<void> | undefined;
  const site = await openSite(courses, {
    ...instance,
    items: {
      ...instance.items,
      async upload(key, content, options) {
        if (switched && typeof content === "string") late.push(content);
        switching ??= site.release({ ...courses, search: { courses: { summary: "fullText" } } });
        await switching;
        switched = true;
        return instance.items.upload(key, content, options);
      },
    },
  });
  await site.settle();
  for (const code of ["A", "B", "C", "D"]) {
    await site.publish("courses", {
      code,
      title: "Weather",
      summary: "Forecast " + code,
      notes: "None",
    });
  }
  await site.settle();
  expect(switched).toBe(true);
  expect(late).toEqual([]);
  expect(instance.texts()).toEqual([]);
});

it("indexes publication from an older release under the live field settings", async () => {
  const instance = instanceInMemory();
  const site = await openSite(courses, instance);
  const draft = await site.draft("courses", {
    code: "A",
    title: "Weather",
    summary: "Forecast",
    notes: "None",
  });
  await site.release({ ...courses, search: { courses: { summary: "fullText" } } });
  await site.settle();
  await site.publishDraft(draft, 1);
  await site.settle();
  expect(instance.ingested).toEqual([]);
  expect(titles(await site.find("forecast", { mode: "fullText" }))).toEqual(["Weather"]);
});
