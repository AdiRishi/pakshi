import type { Fields, SiteDefinition } from "@repo/definition";
import { answerTo } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { published, records, type Row } from "../../src/contract/index.ts";
import { collection, openSite, signedInAs, siteOf, text } from "../site.ts";

/** What a member of staff does to one entry in Studio, who sees the newest revision each time. */
async function openStudio(
  definition: SiteDefinition,
  { others }: { others?: Parameters<typeof openSite>[2] } = {},
) {
  const site = await openSite(definition, undefined, others);
  const languages = definition.languages;
  const entry = (collection: string, id: string) => {
    const name = { collection, id };
    const open = () => site.staff("content.open", name);
    let revision: string | null = null;
    const known = async () => {
      const { state } = await open();
      if (!state) throw new Error("Save the entry before publishing it.");
      return state.revision;
    };
    return {
      save: async (values: Row, language = languages[0], seo?: { title: string }) => {
        if (revision !== null) revision = await known();
        ({ revision } = await site.staff("content.save_draft", {
          ...name,
          language,
          values,
          seo: seo ? { ...seo, description: null, image: null } : null,
          revision,
        }));
        return revision;
      },
      publish: async (chosen: readonly string[] = languages) =>
        site.staff("content.publish", { ...name, languages: chosen, revision: await known() }),
      publishAs: (revision: string) =>
        site.staff("content.publish", { ...name, languages, revision }),
      schedule: async (at: Date) =>
        site.staff("content.schedule", {
          ...name,
          languages,
          at: at.getTime(),
          revision: await known(),
        }),
      unpublish: async (chosen: readonly string[]) =>
        site.staff("content.unpublish", { ...name, languages: chosen, revision: await known() }),
      delete: async () => site.staff("content.delete", { ...name, revision: await known() }),
      open,
      versions: () => site.staff("content.versions", name),
      restore: async (number: number) =>
        site.staff("content.restore_version", { ...name, number, revision: await known() }),
      read: (language: string | null = null, options: Parameters<typeof site.get>[2] = {}) =>
        site.get(collection, id, { language, ...options }, signedInAs(null)),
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
      events: ["content.published"].map((event) => ({ event, name: "Hear it" })),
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
    problems: [{ field: "intro", language: "hi" }],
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
  await studio.settle();
  expect(studio.events).toMatchObject(
    ["en", "fr", "hi"].map((language) => ({
      event: { collection: "articles", language, first: true, entry: { id: "one" } },
    })),
  );
  expect(studio.events.find(({ event }) => event.language === "fr")?.event).toMatchObject({
    entry: french,
  });

  // What all languages share goes out everywhere, and the other texts stay as they were.
  studio.events.length = 0;
  await article.save({ title: "Storm", section: "News" }, "en");
  await article.save({ title: "Orage" }, "fr");
  await article.publish(["en"]);
  expect(await article.read("fr")).toMatchObject({ title: "Il va pleuvoir", section: "News" });
  await studio.settle();
  expect(studio.events).toMatchObject([
    { name: "content.published", event: { language: "en", first: false } },
  ]);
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

const parts = {
  facts: { title: text, lines: { kind: "text", multiline: true } },
  photo: { image: { kind: "image" }, credit: { kind: "text", optional: true } },
  figures: {
    year: { kind: "number" },
    isFinal: { kind: "boolean" },
    source: { kind: "text", default: "Statistics Mauritius" },
  },
} as const satisfies Record<string, Fields>;
const stories = siteOf({
  stories: collection("content", {
    title: text,
    body: { kind: "richText", blocks: parts },
    sections: { kind: "blocks", types: parts, optional: true },
  }),
});
const block = (name: string, values: Row) => ({
  type: "block",
  attrs: { id: name, block: name, values },
});
const textOf = (...content: readonly Row[]) => ({
  $text: { document: { type: "doc", content }, plain: "" },
});

it("publishes nothing whose required authors, topics or sections are empty", async () => {
  const studio = await openStudio(
    siteOf({
      writers: collection("content", { name: text }),
      posts: collection("content", {
        authorIds: { kind: "reference", to: "writers", many: true },
        topics: { kind: "select", options: ["Sea", "Land"], many: true },
        sections: { kind: "blocks", types: { words: { words: text } } },
      }),
    }),
  );
  const post = studio.entry("posts", "one");
  await post.save({ authorIds: [], sections: [] });
  await expect(post.publish()).rejects.toMatchObject({
    fields: ["authorIds", "topics", "sections"],
  });
});

it("publishes no part of a page or a text without what it needs", async () => {
  const studio = await openStudio(stories);
  const story = studio.entry("stories", "one");
  const image = { $image: { id: await studio.saveImage("port.png"), alt: "The port" } };
  await story.save({
    title: "The port",
    body: textOf(
      { type: "paragraph", content: [{ type: "text", text: "It opens in May." }] },
      block("facts", { title: "In short", lines: " " }),
      { type: "blockquote", content: [block("photo", {})] },
      { type: "image", attrs: { image: null } },
      block("figures", {}),
    ),
    sections: [
      { type: "photo", image: null },
      { type: "figures", year: 2027 },
    ],
  });
  const missing = {
    code: "invalid",
    fields: ["body", "sections"],
    problems: [
      { field: "body", path: "body.1.lines" },
      { field: "body", path: "body.2.image" },
      { field: "body", path: "body.3" },
      { field: "body", path: "body.4.year" },
      { field: "sections", path: "sections.1.image" },
    ],
  };
  await expect(story.publish()).rejects.toMatchObject(missing);
  await expect(story.schedule(new Date(studio.clock.now + 60_000))).rejects.toMatchObject(missing);
  await story.save({ body: textOf({ type: "paragraph" }), sections: [] });
  await expect(story.publish()).rejects.toMatchObject({ problems: [{ field: "body" }] });

  await story.save({
    body: textOf(
      block("facts", { title: "In short", lines: "It opens in May." }),
      block("photo", { image }),
      block("figures", { year: 2027 }),
    ),
    sections: [],
  });
  await story.publish();
  expect(await story.read()).toMatchObject({
    body: {
      $text: {
        document: {
          content: [
            block("facts", { title: "In short", lines: "It opens in May." }),
            block("photo", { image, credit: null }),
            // What nobody wrote is there with its default.
            block("figures", { year: 2027, isFinal: false, source: "Statistics Mauritius" }),
          ],
        },
      },
    },
  });
});

it("publishes a page in every language at once when nothing on it is translated", async () => {
  const studio = await openStudio(
    siteOf(
      { front: collection("single", { lead: text }, { path: "/$language" }) },
      { languages: ["en", "fr"] },
    ),
  );
  const front = studio.entry("front", "front");
  await front.save({ lead: "The port" }, "fr", { title: "À la une" });
  await front.publish(["fr"]);
  const languages = ["en", "fr"];
  expect(await front.read("en")).toMatchObject({
    lead: "The port",
    languages,
    seo: { title: "The port" },
  });
  expect(await front.read("fr")).toMatchObject({ languages, seo: { title: "À la une" } });
  await front.unpublish(["fr"]);
  expect((await front.open()).state?.published).toEqual([]);
  for (const language of languages)
    expect(await front.read(language)).toMatchObject({ lead: null });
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
    capacity: [{ max: 1, during: ["starts", "ends"], where: { format: "Hall" } }],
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

it("shows the same fields in a page as in a filter, also for letters with an accent", async () => {
  const schools = collection(
    "content",
    { name: text, head: { kind: "text", optional: true } },
    { showIf: { head: { name: { contains: "école" } } } },
  );
  const studio = await openStudio(siteOf({ schools }));
  const names = ["ÉCOLE du Nord", "École du Sud", "éCOLE de l'Est"];
  for (const [index, name] of names.entries()) {
    const school = studio.entry("schools", `school-${index}`);
    await school.save({ name, head: "Asha" });
    await school.publish();
  }
  const shown = (await studio.list("schools")).items.filter(({ head }) => head !== null);
  const found = (await studio.list("schools", { where: { head: "Asha" } })).items;
  expect(new Set(found.map(({ name }) => name))).toEqual(new Set(names));
  expect(shown).toEqual(found);
});

it("says when staff last published a change, and not when they only saved one", async () => {
  const studio = await openStudio(news);
  const article = studio.entry("articles", "one");
  await article.save({ title: "Rain", intro: "Take a coat." }, "en");
  await article.publish(["en"]);
  const first = { $date: "2027-01-01T00:00:00.000Z" };
  expect(await article.read("en")).toMatchObject({ publishedAt: first, updatedAt: first });

  studio.clock.now = Date.parse("2027-01-03T09:00:00Z");
  await article.save({ title: "Storm" }, "en");
  expect(await article.read("en")).toMatchObject({ title: "Rain", updatedAt: first });
  await studio.settle();
  studio.events.length = 0;
  await article.publish(["en"]);
  const changed = await article.read("en");
  const second = { $date: "2027-01-03T09:00:00.000Z" };
  expect(changed).toMatchObject({ title: "Storm", publishedAt: first, updatedAt: second });
  await studio.settle();
  expect(studio.events).toMatchObject([
    {
      name: "content.published",
      event: { entry: { title: "Storm", publishedAt: first, updatedAt: second } },
    },
  ]);
});

it("sends the backdated article date and the actual time of the new translation", async () => {
  const site = await openStudio(news);
  const article = site.entry("articles", "one");
  await article.save({ title: "Rain", intro: "Take a coat." }, "en");
  const { revision } = await article.publish(["en"]);
  const publishedAt = { $date: "2025-05-14T12:00:00.000Z" };
  await site.staff("content.set_published_at", {
    collection: "articles",
    id: "one",
    revision,
    at: Date.parse(publishedAt.$date),
  });
  const updatedAt = { $date: "2027-01-03T09:00:00.000Z" };
  site.clock.now = Date.parse(updatedAt.$date);
  await article.save({ title: "Pluie", intro: "Prenez un manteau." }, "fr");
  await article.publish(["fr"]);
  await site.settle();

  const translated = { title: "Pluie", publishedAt, updatedAt };
  expect(await article.read("fr")).toMatchObject(translated);
  expect((await article.versions())[0]).toMatchObject({
    languages: ["fr"],
    at: Date.parse(updatedAt.$date),
  });
  expect(site.events.filter(({ event }) => event.language === "fr")).toMatchObject([
    { name: "content.published", event: { first: true, entry: translated } },
  ]);
});

it("publishes at its time, and leaves a draft with the reason if the hall is taken", async () => {
  const studio = await openStudio(events);
  const film = studio.entry("events", "film");
  const quiz = studio.entry("events", "quiz");
  const call = studio.entry("events", "call");
  await film.save({ title: "Film", starts: at(18), ends: at(20), format: "Hall" });
  await quiz.save({ title: "Quiz", starts: at(19), ends: at(21), format: "Hall" });
  await call.save({ title: "Call", starts: at(19), ends: at(21), format: "Online" });
  for (const entry of [film, quiz, call]) await entry.schedule(new Date("2027-01-02T09:00:00Z"));

  studio.clock.now = Date.parse("2027-01-02T08:59:00Z");
  await studio.settle();
  expect((await studio.list("events")).items).toEqual([]);
  await film.publish();
  studio.clock.now = Date.parse("2027-01-02T09:00:00Z");
  await studio.settle();
  const { items } = await studio.list("events", { orderBy: [["title", "asc"]] });
  expect(items).toMatchObject([
    { title: "Call", publishedAt: { $date: "2027-01-02T09:00:00.000Z" } },
    { title: "Film", publishedAt: { $date: "2027-01-02T08:59:00.000Z" } },
  ]);
  expect((await quiz.open()).state).toMatchObject({
    scheduled: null,
    problem: expect.stringContaining("Film"),
  });

  await film.save({ ends: at(19) });
  await film.publish();
  await quiz.publish();
  expect(await quiz.read()).toMatchObject({ title: "Quiz" });
  expect((await quiz.open()).state?.problem).toBeNull();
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
  const reviewed = await event.save({ title: "Two" });
  await expect(event.publishAs(seen)).rejects.toMatchObject({ code: "condition" });
  const twice = await Promise.allSettled([event.publishAs(reviewed), event.publishAs(reviewed)]);
  expect(twice.find((one) => one.status === "rejected")?.reason).toMatchObject({
    code: "condition",
  });
  expect(twice.map(({ status }) => status).toSorted()).toEqual(["fulfilled", "rejected"]);
  expect(await event.versions()).toMatchObject([
    { number: 2, by: "Asha" },
    { number: 1, languages: ["en"] },
  ]);
  await event.restore(1);
  expect(await event.read()).toMatchObject({ title: "Two" });
  await event.publish();
  expect(await event.read()).toMatchObject({ title: "One" });
});

it("uses singleton field defaults and the site name when no title is available", async () => {
  const studio = await openStudio(
    siteOf({
      home: collection("single", { headline: { kind: "text", default: "Hello" } }, { path: "/" }),
      about: collection("single", { intro: { kind: "text", optional: true } }, { path: "/about" }),
      fees: collection("single", {
        month: { kind: "money", currency: "GBP" },
        extras: { kind: "list", optional: true, fields: { name: text } },
      }),
    }),
  );
  const home = studio.entry("home", "home");
  expect(await home.read()).toMatchObject({ id: "home", headline: "Hello", url: { $path: "/" } });
  await home.save({ headline: "Welcome" });
  await home.publish();
  expect(await home.read()).toMatchObject({ headline: "Welcome", seo: { title: "Welcome" } });
  // A page reads one that nobody has written yet: a required field without a default is `null`.
  expect(await studio.get("fees", "fees")).toMatchObject({ month: null, extras: [] });
  const about = studio.entry("about", "about");
  await about.save({});
  await about.publish();
  expect(await about.read()).toMatchObject({ seo: { title: "A site", description: "" } });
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

  studio.clock.now += 1000;
  await studio.activate(1);
  await page.save({ title: "New" });
  await page.publish();
  expect(await page.read()).not.toHaveProperty("lead");
  studio.clock.now += 1000;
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

it("refuses to take away a language if some entries are in no other", async () => {
  const pages = siteOf(
    { pages: collection("content", { title: { kind: "text", translated } }) },
    { languages: ["en", "fr"] },
  );
  const studio = await openStudio(pages);
  for (const [id, language] of [
    ["one", "en"],
    ["two", "fr"],
    ["three", "fr"],
  ] as const) {
    const page = studio.entry("pages", id);
    await page.save({ title: id }, language);
    await page.publish([language]);
  }
  await expect(studio.release({ ...pages, languages: ["en"] })).rejects.toMatchObject({
    message: expect.stringMatching(/^2 entries of pages would disappear/u),
  });
});

it("keeps a text empty that staff cleared, when its field gets languages or loses them", async () => {
  const pages = (note: { translated?: boolean }) =>
    siteOf(
      {
        pages: collection("content", {
          title: text,
          note: { kind: "text", optional: true, ...note },
        }),
      },
      { languages: ["en", "fr"] },
    );
  const studio = await openStudio(pages({}));
  const page = studio.entry("pages", "one");
  await page.save({ title: "One", note: "secret plan" });
  await page.publish();
  await studio.release(pages({ translated }));
  expect(await page.read("en")).toMatchObject({ note: "secret plan" });
  await page.save({ note: null }, "en");
  await page.publish();
  expect(await page.read("en")).toMatchObject({ note: null });
  await page.save({ note: "Autre plan" }, "en");
  await studio.release(pages({}));
  await page.save({ note: null });
  await page.publish();
  expect(await page.read("fr")).toMatchObject({ note: null });
});

it("keeps every address when a slug gets languages of its own, or loses them", async () => {
  const pages = (slug: { translated?: boolean }) =>
    siteOf(
      {
        pages: collection(
          "content",
          { title: text, slug: { kind: "slug", from: "title", ...slug } },
          { path: "/$language/$slug" },
        ),
      },
      { languages: ["en", "fr"] },
    );
  const studio = await openStudio(pages({}));
  const about = studio.entry("pages", "about");
  await about.save({ title: "About" });
  await about.publish();

  await studio.release(pages({ translated }));
  await about.save({ title: "About us" });
  await about.publish();
  expect(await about.read("fr")).toMatchObject({ slug: "about" });
  const other = studio.entry("pages", "other");
  await other.save({ title: "About" });
  await other.publish(["en"]);
  expect(await other.read("en")).toMatchObject({ slug: "about-2" });
  await other.save({ slug: "about" }, "en");
  await expect(other.publish(["en"])).rejects.toMatchObject({ code: "duplicate" });

  const french = studio.entry("pages", "french");
  await french.save({ title: "Team", slug: "equipe" }, "fr");
  await french.publish(["fr"]);
  await studio.release(pages({}));
  const late = studio.entry("pages", "late");
  await late.save({ title: "Equipe" });
  await late.publish(["en"]);
  expect(await late.read("en")).toMatchObject({ slug: "equipe-2" });
});

it("finds an entry by its old address, and its draft, after its fields got other names", async () => {
  const pages = (fields: Fields, path: string) =>
    siteOf({ pages: collection("content", fields, { path }) });
  const studio = await openStudio(
    pages({ title: text, slug: { kind: "slug", from: "title" } }, "/$slug"),
  );
  const about = studio.entry("pages", "about");
  await about.save({ title: "About" });
  await about.publish();
  await about.save({ title: "About us" });

  await studio.release(
    pages(
      {
        headline: { ...text, renamedFrom: "title" },
        address: { kind: "slug", from: "headline", renamedFrom: "slug" },
      },
      "/$address",
    ),
  );
  expect(await studio.get("pages", { address: "about" })).toMatchObject({ headline: "About" });
  await about.publish();
  expect(await studio.get("pages", { address: "about" })).toMatchObject({ headline: "About us" });
  const other = studio.entry("pages", "other");
  await other.save({ headline: "Other", address: "about" });
  await expect(other.publish()).rejects.toMatchObject({ code: "duplicate" });
});

it("publishes a draft that names something deleted, if the reference is cleared", async () => {
  const to = (many: boolean) =>
    ({ kind: "reference", to: "writers", many, optional: true, whenDeleted: "clear" }) as const;
  const studio = await openStudio(
    siteOf({
      writers: collection("content", { name: text }),
      posts: collection("content", { title: text, authorId: to(false), readerIds: to(true) }),
    }),
  );
  for (const id of ["asha", "tom"]) {
    const person = studio.entry("writers", id);
    await person.save({ name: id });
    await person.publish();
  }
  const post = studio.entry("posts", "one");
  await post.save({ title: "One", authorId: "asha", readerIds: ["asha", "tom"] });
  await post.publish();
  await studio.entry("writers", "asha").delete();
  await post.save({ title: "Two" });
  await post.publish();
  expect(await post.read()).toMatchObject({ title: "Two", authorId: null, readerIds: ["tom"] });
});

it("gives a single in every language what all of them share, as soon as one is published", async () => {
  const front = collection("single", {
    replyUntil: { kind: "date" },
    photos: { kind: "list", optional: true, fields: { name: text } },
    headline: {
      kind: "text",
      translated,
      default: { en: "Come to our wedding", pl: "Zapraszamy na ślub" },
    },
    note: { kind: "text", translated, optional: true, multiline: true },
  });
  const studio = await openStudio(siteOf({ front }, { languages: ["en", "pl"] }));
  const read = (language: string) => studio.get("front", "front", { language });
  // Before anybody published it, a page reads the default of its language, and `null` for the rest.
  expect(await read("pl")).toMatchObject({ replyUntil: null, headline: "Zapraszamy na ślub" });

  const page = studio.entry("front", "front");
  // What the languages share is missing once.
  await page.save({ note: "Write to us" }, "en");
  await expect(page.publish(["en", "pl"])).rejects.toMatchObject({
    problems: [{ field: "replyUntil" }],
  });
  const shared = { replyUntil: "2027-05-01", photos: [{ id: "a", name: "The barn" }] };
  await page.save({ ...shared, note: "Napisz do nas" }, "pl");
  await page.publish(["pl"]);
  expect(await read("pl")).toMatchObject({ ...shared, headline: "Zapraszamy na ślub" });
  expect(await read("en")).toMatchObject({
    ...shared,
    headline: "Come to our wedding",
    note: null,
    languages: ["pl"],
  });
});

it("fills a new text in with its default in the language of the page", async () => {
  const pages = (more: Fields) =>
    siteOf(
      { pages: collection("content", { title: { kind: "text", translated }, ...more }) },
      { languages: ["en", "fr"] },
    );
  const studio = await openStudio(pages({}));
  const page = studio.entry("pages", "one");
  await page.save({ title: "Boats" }, "en");
  await page.save({ title: "Bateaux" }, "fr");
  await page.publish();
  const says = (plain: string) => {
    const content = [{ type: "paragraph", content: [{ type: "text", text: plain }] }];
    return { $text: { document: { type: "doc", content }, plain } };
  };
  await studio.release(
    pages({
      button: { kind: "text", translated, default: { en: "Book", fr: "Réserver" } },
      rules: {
        kind: "richText",
        translated,
        default: { en: says("No dogs."), fr: says("Pas de chiens.") },
      },
    }),
  );
  expect(await page.read("fr")).toMatchObject({
    button: "Réserver",
    rules: says("Pas de chiens."),
  });
  const { items } = await studio.list("pages", { language: "fr", where: { button: "Réserver" } });
  expect(items).toMatchObject([{ title: "Bateaux", button: "Réserver" }]);
});

it("tells other modules what visitors read in another way, and which records go with an entry", async () => {
  const heard: unknown[] = [];
  const listener = {
    id: "listener",
    migrations: [],
    answers: [
      answerTo(published, "changed", ({ entries }) =>
        Effect.sync(() => void heard.push({ changed: entries })),
      ),
      answerTo(records, "removed", ({ records: names }) =>
        Effect.sync(() => void heard.push({ removed: names })),
      ),
    ],
  };
  const site = await openStudio(
    siteOf({
      concerts: collection("content", { title: text }),
      seats: collection("records", {
        concertId: { kind: "reference", to: "concerts", whenDeleted: "delete" },
      }),
    }),
    { others: [listener] },
  );
  const concert = site.entry("concerts", "spring");
  await concert.save({ title: "Spring" });
  expect(heard).toEqual([]);

  await concert.publish();
  const changed = { changed: [{ collection: "concerts", id: "spring" }] };
  expect(heard.splice(0)).toEqual([changed]);

  const seat = (await site.create("seats", { concertId: "spring" })).id;
  await concert.delete();
  expect(heard).toHaveLength(2);
  expect(heard).toEqual(
    expect.arrayContaining([{ removed: [{ collection: "seats", id: seat }] }, changed]),
  );
  expect(await site.get("seats", seat)).toBeNull();
});

it("restores both banner versions after a redesign without changing what visitors see", async () => {
  const banner = { caption: text };
  const pages = (sections: Fields[string]) =>
    siteOf({ pages: collection("content", { title: text, sections }) });
  const studio = await openStudio(pages({ kind: "blocks", types: { banner } }));
  const page = studio.entry("pages", "home");
  const first = { id: "existing", type: "banner", caption: "Book now" };
  await page.save({ title: "Home", sections: [first] });
  await page.publish();
  await studio.release(
    pages({
      kind: "blocks",
      types: { banner, campaign: { heading: text, action: text } },
      versions: { campaign: { of: "banner", number: 2 } },
    }),
  );
  await page.save({ title: "Classes" });
  expect((await page.open()).languages[0]?.values["sections"]).toEqual([first]);

  const second = { id: "new", type: "campaign", heading: "Winter", action: "Book now" };
  await page.save({ sections: [first, second] });
  await page.publish();
  await page.save({ sections: [{ ...second, action: "Reserve" }, first] });
  await page.publish();
  await page.restore(2);
  expect((await page.open()).languages[0]?.values["sections"]).toEqual([first, second]);
  expect(await page.read()).toMatchObject({ sections: [{ ...second, action: "Reserve" }, first] });
});

it("updates shared hours everywhere while a copied banner changes on one page only", async () => {
  const studio = await openStudio(
    siteOf({
      hours: collection("content", { times: text }),
      pages: collection("content", {
        hoursId: { kind: "reference", to: "hours" },
        sections: { kind: "blocks", types: { banner: { caption: text } } },
      }),
    }),
  );
  const hours = studio.entry("hours", "holiday");
  await hours.save({ times: "10 to 4" });
  await hours.publish();
  const visit = studio.entry("pages", "visit");
  const home = studio.entry("pages", "home");
  const banner = { id: "original", type: "banner", caption: "Book now" };
  const copy = { ...banner, id: "copy" };
  await visit.save({ hoursId: "holiday", sections: [banner] });
  await visit.publish();
  await home.save({ hoursId: "holiday", sections: [copy] });
  await home.publish();
  await home.save({ sections: [{ ...copy, caption: "Reserve" }] });
  await home.publish();
  await hours.save({ times: "11 to 3" });
  await hours.publish();
  const options = { include: ["hours"] };
  expect(await home.read(null, options)).toMatchObject({
    hours: { times: "11 to 3" },
    sections: [{ id: "copy", caption: "Reserve" }],
  });
  expect(await visit.read(null, options)).toMatchObject({
    hours: { times: "11 to 3" },
    sections: [banner],
  });
});

it("refuses ambiguous block IDs before one caption can replace another", async () => {
  const studio = await openStudio(stories);
  const page = studio.entry("stories", "ambiguous");
  const facts = { id: "same", type: "facts", title: "Hours", lines: "10 to 4" };
  await expect(
    page.save({ sections: [facts, { ...facts, title: "Prices" }] }),
  ).rejects.toMatchObject({ code: "invalid", fields: ["sections"] });
});

it("keeps the published page when an older editor adds a retired block", async () => {
  const pages = (legacy: boolean) =>
    siteOf({
      pages: collection("content", {
        title: text,
        sections: {
          kind: "blocks",
          types: { banner: { caption: text }, ...(legacy && { offer: { caption: text } }) },
        },
        ...(!legacy && {
          notice: { kind: "text", translated: true, default: { en: "Welcome" } } as const,
        }),
      }),
    });
  const site = await openStudio(pages(true));
  const page = site.entry("pages", "home");
  const banner = { id: "top", type: "banner", caption: "Book now" };
  await page.save({ title: "Home", sections: [banner] });
  await page.publish();
  const revision = await page.save({ sections: [{ ...banner, type: "offer" }] });
  await site.release(pages(false));
  const publish = (revision: string) =>
    site.staff(
      "content.publish",
      {
        collection: "pages",
        id: "home",
        languages: ["en"],
        revision,
      },
      { release: 1 },
    );
  await expect(publish(revision)).rejects.toMatchObject({
    code: "invalid",
    problems: [{ path: "sections.1" }],
  });
  expect(await page.read()).toMatchObject({ sections: [banner] });
  const replacement = { ...banner, caption: "Reserve" };
  await publish(await page.save({ sections: [replacement] }));
  expect(await page.read()).toMatchObject({ sections: [replacement], notice: "Welcome" });
});

it("keeps the last translation the live site can show until the whole page is withdrawn", async () => {
  const pages = { pages: collection("content", { title: { kind: "text", translated } }) };
  const site = await openStudio(siteOf(pages, { languages: ["en", "fr"] }));
  const page = site.entry("pages", "home");
  await page.save({ title: "Home" }, "en");
  await page.save({ title: "Accueil" }, "fr");
  const { revision } = await page.publish();
  await site.release(siteOf(pages));
  const takeDown = (languages: readonly string[]) =>
    site.staff(
      "content.unpublish",
      {
        collection: "pages",
        id: "home",
        revision,
        languages,
      },
      { release: 1 },
    );
  await expect(takeDown(["en"])).rejects.toMatchObject({ code: "invalid", collection: "pages" });
  expect(await page.read()).toMatchObject({ title: "Home" });
  await takeDown(["en", "fr"]);
  expect(await page.read()).toBeNull();
});

it("checks the French blocks a shared switch would reveal when only English is published", async () => {
  const pages = (legacy: boolean) =>
    siteOf(
      {
        pages: collection(
          "content",
          {
            open: { kind: "boolean" },
            details: {
              kind: "blocks",
              translated,
              optional: true,
              types: {
                banner: { caption: text },
                ...(legacy && { offer: { caption: text } }),
              },
            },
          },
          { showIf: { details: { open: true } } },
        ),
      },
      { languages: ["en", "fr"] },
    );
  const site = await openStudio(pages(true));
  const page = site.entry("pages", "home");
  await page.save({ open: false, details: [{ type: "banner", caption: "Home" }] }, "en");
  await page.save({ details: [{ type: "offer", caption: "Accueil" }] }, "fr");
  await page.publish();
  const revision = await page.save({ open: true }, "en");
  await site.release(pages(false));
  await expect(
    site.staff(
      "content.publish",
      {
        collection: "pages",
        id: "home",
        revision,
        languages: ["en"],
      },
      { release: 1 },
    ),
  ).rejects.toMatchObject({
    code: "invalid",
    problems: [{ path: "details.1", language: "fr" }],
  });
  expect(await page.read("fr")).toMatchObject({ open: false, details: [] });
  expect(await page.read("en")).toMatchObject({ open: false, details: [] });
});

it("lets staff approve an existing review after taking its article offline", async () => {
  const site = await openStudio(
    siteOf({
      articles: collection("content", { title: text }),
      reviews: collection(
        "records",
        {
          articleId: { kind: "reference", to: "articles" },
          words: text,
        },
        { moderated: true },
      ),
    }),
  );
  const article = site.entry("articles", "pottery");
  await article.save({ title: "Pottery" });
  await article.publish();
  const { id } = await site.create("reviews", { articleId: "pottery", words: "Useful" });
  await article.unpublish(["en"]);
  await site.staff("records.approve", { collection: "reviews", id });
  expect(await site.get("reviews", id, {}, signedInAs(null))).toMatchObject({ words: "Useful" });
  expect(await article.read()).toBeNull();
});

it("keeps the renderer used in a published translation until its replacement is online", async () => {
  const pages = (blocks: Readonly<Record<string, Fields>>) =>
    siteOf(
      { pages: collection("content", { body: { kind: "richText", blocks, translated } }) },
      { languages: ["en", "fr"] },
    );
  const byline = { words: text };
  const studio = await openStudio(pages({ caption: { words: text }, byline }));
  const page = studio.entry("pages", "port");
  const body = (type: string) =>
    textOf({ type: "blockquote", content: [block(type, { words: "Asha" })] });
  await page.save({ body: body("byline") });
  await page.save({ body: body("caption") }, "fr");
  await page.publish();
  await page.save({ body: body("byline") }, "fr");
  await expect(studio.prepareRelease(pages({ byline }))).rejects.toMatchObject({
    code: "invalid",
    message: expect.stringMatching(/pages\.body.*Migrate/u),
  });
  expect(await page.read("fr")).toMatchObject({ body: body("caption") });
  await page.publish(["fr"]);
  await studio.release(pages({ byline }));
  expect(await page.read("fr")).toMatchObject({ body: body("byline") });
});

it("checks a hidden block when a new default makes its section visible", async () => {
  const parts = { caption: { words: text }, byline: { words: text } };
  const studio = await openStudio(
    siteOf({
      pages: collection("content", { sections: { kind: "blocks", optional: true, types: parts } }),
    }),
  );
  const page = studio.entry("pages", "about");
  await page.save({ sections: [{ type: "caption", words: "The port" }] });
  await page.publish();
  const pages = (visible: boolean) =>
    siteOf({
      pages: collection(
        "content",
        {
          open: { kind: "boolean", default: visible },
          sections: { kind: "blocks", optional: true, types: { byline: parts.byline } },
        },
        { showIf: { sections: { open: true } } },
      ),
    });
  await studio.release(pages(false));
  expect(await page.read()).toMatchObject({ sections: [] });
  await expect(studio.prepareRelease(pages(true))).rejects.toThrow("pages.sections");
});

it("lets staff take down a page after its other language leaves the site", async () => {
  const pages = { pages: collection("content", { title: { kind: "text", translated } }) };
  const site = await openStudio(siteOf(pages, { languages: ["en", "fr"] }));
  const page = site.entry("pages", "home");
  await page.save({ title: "Home" }, "en");
  await page.save({ title: "Accueil" }, "fr");
  await page.publish();
  await site.release(siteOf(pages));
  await page.unpublish(["en"]);
  expect(await page.read()).toBeNull();
});

it("lets a site make an offline reference optional and add a note beside it", async () => {
  const pages = (editable: boolean) => {
    const article = { kind: "reference", to: "articles" } as const;
    return siteOf({
      articles: collection("content", { title: text }),
      reviews: collection("records", {
        article: { ...article, optional: editable },
        sources: {
          kind: "list",
          fields: {
            article,
            ...(editable && { note: { kind: "text" as const, optional: true } }),
          },
        },
      }),
    });
  };
  const site = await openStudio(pages(false));
  const article = site.entry("articles", "pottery");
  await article.save({ title: "Pottery" });
  await article.publish();
  const sources = [{ id: "original", article: "pottery" }];
  const { id } = await site.create("reviews", { article: "pottery", sources });
  await article.unpublish(["en"]);
  await site.release(pages(true));
  expect(await site.get("reviews", id)).toMatchObject({ article: "pottery", sources });
});
