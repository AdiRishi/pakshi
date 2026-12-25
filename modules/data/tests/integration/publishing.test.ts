import type { Fields, SiteDefinition } from "@repo/definition";
import { afterEach, expect, it, vi } from "vitest";

import {
  deleteEntry,
  listVersions,
  publish,
  restoreVersion,
  saveDraft,
  schedule,
  unpublish,
  type Row,
} from "../../src/index.ts";
import { collection, openSite, siteOf, text } from "../site.ts";

afterEach(() => vi.useRealTimers());

/** What a member of staff does to one entry in Studio, who sees the newest revision each time. */
async function openStudio(definition: SiteDefinition) {
  const site = await openSite(definition);
  const languages = definition.languages;
  const entry = (collection: string, id: string) => {
    const name = { collection, id };
    let revision: string | null = null;
    const known = async () => {
      const [row] = await site.rows(
        `SELECT revision FROM pakshi_entries WHERE collection = '${collection}' AND id = '${id}'`,
      );
      return String(row?.revision);
    };
    return {
      save: async (values: Row, language: string | null = null) => {
        if (revision !== null) revision = await known();
        ({ revision } = await site.during(saveDraft({ ...name, language, values, revision })));
        return revision;
      },
      publish: async (chosen: readonly string[] = languages) =>
        site.during(publish({ ...name, languages: chosen, revision: await known() })),
      publishAs: (revision: string) => site.during(publish({ ...name, languages, revision })),
      schedule: async (at: Date) =>
        site.during(schedule({ ...name, languages, at, revision: await known() })),
      unpublish: (chosen: readonly string[]) =>
        site.during(unpublish({ ...name, languages: chosen })),
      delete: async () => site.during(deleteEntry({ ...name, revision: await known() })),
      versions: () => site.during(listVersions(name)),
      restore: async (number: number) =>
        site.during(restoreVersion({ ...name, number, revision: await known() })),
      read: (language: string | null = null, options: Parameters<typeof site.get>[2] = {}) =>
        site.get(collection, id, { language, ...options }),
    };
  };
  return { ...site, entry };
}

const translated = true;
const news = siteOf(
  {
    articles: collection(
      "content",
      {
        title: { kind: "text", translated },
        slug: { kind: "slug", from: "title", translated },
        intro: { kind: "text", multiline: true, translated },
        photo: { kind: "image", optional: true },
        section: { kind: "select", options: ["News", "Sport"], default: "News" },
      },
      { path: "/$language/news/$slug" },
    ),
  },
  {
    languages: ["en", "fr", "hi"],
    handlers: {
      events: ["content.published"],
      jobs: [],
      actions: [],
      reports: [],
      workflows: [],
    },
  },
);

it("publishes three languages at once, or none of them", async () => {
  const studio = await openStudio(news);
  const article = studio.entry("articles", "one");
  await article.save({ title: "Rain is coming", intro: "Take a coat." }, "en");
  await article.save({ title: "Il va pleuvoir", intro: "Prenez un manteau." }, "fr");
  await article.save({ title: "बारिश आ रही है" }, "hi");
  await expect(article.publish()).rejects.toMatchObject({
    code: "invalid",
    fields: ["intro"],
    message: "In hi: articles.intro is required.",
  });
  expect(await Promise.all(news.languages.map((language) => article.read(language)))).toEqual([
    null,
    null,
    null,
  ]);

  await article.save({ intro: "छाता ले लो।", section: "Sport" }, "hi");
  await article.publish();
  const french = await article.read("fr");
  expect(french).toMatchObject({
    title: "Il va pleuvoir",
    slug: "il-va-pleuvoir",
    section: "Sport",
    languages: ["en", "fr", "hi"],
    url: { $path: "/fr/news/il-va-pleuvoir" },
    seo: {
      title: "Il va pleuvoir",
      description: "Prenez un manteau.",
      languages: [
        { language: "en", url: { $path: "/en/news/rain-is-coming" } },
        { language: "fr", url: { $path: "/fr/news/il-va-pleuvoir" } },
        { language: "hi", url: { $path: "/hi/news/बारिश-आ-रही-है" } },
      ],
    },
  });
  expect(await studio.get("articles", { slug: "बारिश-आ-रही-है" }, { language: "hi" })).toMatchObject(
    { intro: "छाता ले लो।" },
  );
  expect(studio.queue.map(({ payload }) => payload)).toMatchObject(
    ["en", "fr", "hi"].map((language) => ({
      input: { collection: "articles", language, first: true, entry: { id: "one" } },
    })),
  );
  expect(studio.queue[1]).toMatchObject({ payload: { input: { entry: french } } });

  // What all languages share goes out everywhere, and the other texts stay as they were.
  studio.queue.length = 0;
  await article.save({ title: "Storm", section: "News" }, "en");
  await article.save({ title: "Orage" }, "fr");
  await article.publish(["en"]);
  expect(await article.read("fr")).toMatchObject({ title: "Il va pleuvoir", section: "News" });
  expect(studio.queue).toMatchObject([{ payload: { input: { language: "en", first: false } } }]);
  await article.unpublish(["fr"]);
  expect(await article.read("fr")).toBeNull();
  expect(await article.read("en")).toMatchObject({ languages: ["en", "hi"] });
});

it("finds an entry by every address that it ever had, and gives them to nobody else", async () => {
  const studio = await openStudio(news);
  const first = studio.entry("articles", "one");
  const intro = "Text";
  await first.save({ title: "Budget", intro }, "en");
  await first.publish(["en"]);
  await first.save({ title: "The new budget" }, "en");
  await first.publish(["en"]);
  expect(await first.read("en")).toMatchObject({ slug: "budget" });
  for (const slug of ["budget-2027", "budget-2028"]) {
    await first.save({ slug }, "en");
    await first.publish(["en"]);
  }
  for (const slug of ["budget", "budget-2027", "budget-2028"])
    expect(await studio.get("articles", { slug }, { language: "en" })).toMatchObject({
      id: "one",
      slug: "budget-2028",
    });
  expect(await studio.get("articles", { slug: "budget" }, { language: "fr" })).toBeNull();

  const others = ["two", "three", "four"].map((id) => studio.entry("articles", id));
  for (const other of others) await other.save({ title: "Budget", intro }, "en");
  await Promise.all(others.map((other) => other.publish(["en"])));
  const slugs = await Promise.all(others.map((other) => other.read("en")));
  expect(new Set(slugs.map((entry) => entry?.slug))).toEqual(
    new Set(["budget-2", "budget-3", "budget-4"]),
  );
  await others[0]?.save({ slug: "budget-2027" }, "en");
  await expect(others[0]?.publish(["en"])).rejects.toMatchObject({
    code: "duplicate",
    fields: ["slug"],
  });
});

const hall = {
  title: text,
  starts: { kind: "datetime" },
  ends: { kind: "datetime" },
  format: { kind: "select", options: ["Hall", "Online"] },
  callUrl: { kind: "text", optional: true },
} as const;
const events = siteOf({
  events: collection("content", hall, {
    showIf: { callUrl: { format: "Online" } },
    capacity: [{ max: 1, during: ["starts", "ends"], when: { format: "Hall" } }],
  }),
});
const at = (hour: number) => ({ $date: `2027-01-05T${String(hour).padStart(2, "0")}:00:00.000Z` });

it("hides a value with showIf, and brings it back", async () => {
  const studio = await openStudio(events);
  const event = studio.entry("events", "one");
  await event.save({ title: "Film", starts: at(18), ends: at(20), format: "Online", callUrl: "x" });
  await event.publish();
  expect(await event.read()).toMatchObject({ callUrl: "x" });
  const found = () => studio.list("events", { where: { callUrl: "x" } });
  expect((await found()).items).toHaveLength(1);
  await event.save({ format: "Hall" });
  await event.publish();
  expect(await event.read()).toMatchObject({ callUrl: null });
  expect((await found()).items).toEqual([]);
  await event.save({ format: "Online" });
  await event.publish();
  expect(await event.read()).toMatchObject({ callUrl: "x" });
});

it("publishes at its time, and leaves a draft with the reason if the hall is taken", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const studio = await openStudio(events);
  const film = studio.entry("events", "film");
  const quiz = studio.entry("events", "quiz");
  const call = studio.entry("events", "call");
  await film.save({ title: "Film", starts: at(18), ends: at(20), format: "Hall" });
  await quiz.save({ title: "Quiz", starts: at(19), ends: at(21), format: "Hall" });
  await call.save({ title: "Call", starts: at(19), ends: at(21), format: "Online" });
  for (const entry of [film, quiz, call]) await entry.schedule(new Date("2027-01-02T09:00:00Z"));

  vi.setSystemTime(new Date("2027-01-02T08:59:00Z"));
  await studio.settle();
  expect((await studio.list("events")).items).toEqual([]);
  await film.publish();
  vi.setSystemTime(new Date("2027-01-02T09:00:00Z"));
  await studio.settle();
  const { items } = await studio.list("events", { orderBy: [["title", "asc"]] });
  expect(items).toMatchObject([
    { title: "Call", publishedAt: { $date: "2027-01-02T09:00:00.000Z" } },
    { title: "Film", publishedAt: { $date: "2027-01-02T08:59:00.000Z" } },
  ]);
  expect(
    await studio.rows("SELECT publish_at, publish_problem FROM pakshi_entries WHERE id = 'quiz'"),
  ).toEqual([
    { publish_at: null, publish_problem: expect.stringContaining('It is taken by "Film".') },
  ]);

  await film.save({ ends: at(19) });
  await film.publish();
  await quiz.publish();
  await film.save({ ends: at(20) });
  await expect(film.publish()).rejects.toMatchObject({ code: "full", fields: ["starts", "ends"] });
  await quiz.delete();
  await film.publish();
});

it("restores a version as a draft, and lets nobody overwrite the change of another", async () => {
  const studio = await openStudio(events);
  const event = studio.entry("events", "one");
  const seen = await event.save({ title: "One", starts: at(1), ends: at(2), format: "Online" });
  await event.publish();
  await event.save({ title: "Two" });
  await expect(event.publishAs(seen)).rejects.toMatchObject({ code: "condition" });
  const twice = await Promise.allSettled([event.publish(), event.publish()]);
  expect(twice.map(({ status }) => status).toSorted()).toEqual(["fulfilled", "rejected"]);
  expect(await event.versions()).toMatchObject([
    { number: 2, published_by: "Asha" },
    { number: 1, languages: ["en"] },
  ]);
  await event.restore(1);
  expect(await event.read()).toMatchObject({ title: "Two" });
  await event.publish();
  expect(await event.read()).toMatchObject({ title: "One" });
});

it("gives a single its defaults until staff publish it", async () => {
  const studio = await openStudio(
    siteOf({
      home: collection("single", { headline: { kind: "text", default: "Hello" } }, { path: "/" }),
      prices: collection("single", { month: { kind: "money", currency: "GBP" } }),
    }),
  );
  const home = studio.entry("home", "home");
  expect(await home.read()).toMatchObject({ id: "home", headline: "Hello", url: { $path: "/" } });
  await home.save({ headline: "Welcome" });
  await home.publish();
  expect(await home.read()).toMatchObject({ headline: "Welcome", seo: { title: "Welcome" } });
  await expect(studio.get("prices", "prices")).rejects.toMatchObject({
    code: "not_found",
    message: "Nobody has published prices yet, and month has no default.",
  });
});

it("keeps what one release published while an older one goes on", async () => {
  const pages = (fields: Fields) => siteOf({ pages: collection("content", fields) });
  const lead: Fields = { lead: { kind: "text", optional: true } };
  const studio = await openStudio(pages({ title: text }));
  const page = studio.entry("pages", "one");
  await page.save({ title: "Old" });
  await page.publish();
  await studio.release(pages({ title: text, ...lead }));
  expect(await page.read()).toMatchObject({ title: "Old", lead: null });
  await page.save({ lead: "Shown" });
  await page.publish();

  await studio.activate(1);
  await page.save({ title: "New" });
  await page.publish();
  expect(await page.read()).not.toHaveProperty("lead");
  await studio.activate(2);
  expect(await page.read()).toMatchObject({ title: "New", lead: "Shown" });

  await expect(studio.release(pages({ title: text, lead: text, end: text }))).rejects.toMatchObject(
    {
      message: expect.stringMatching(/^pages\.end is required, but 1 entry/u),
    },
  );
  await expect(
    studio.release({ ...pages({ title: text, ...lead }), languages: ["en-GB"] }),
  ).rejects.toMatchObject({ message: expect.stringContaining("would disappear") });
});
