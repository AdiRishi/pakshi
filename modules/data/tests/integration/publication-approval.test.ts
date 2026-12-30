import type { CollectionDefinition, Fields } from "@repo/definition";
import { expect, it } from "vitest";

import type { Row } from "../../src/contract/index.ts";
import { collection, openSite, signedInAs, siteOf, text } from "../site.ts";

const visitor = signedInAs(null);
const languages = ["en", "fr"] as const;
const title = { kind: "text", translated: true } as const;
const venues = ["Hall", "Garden"];
const original = { title: "Fair", venue: "Hall" };
const courses = (options: string[]) =>
  collection("content", { title, venue: { kind: "select", options } });

async function open(definition: CollectionDefinition) {
  const entry = { collection: "courses", id: definition.made === "single" ? "courses" : "fair" };
  const siteWith = (courses: CollectionDefinition) => siteOf({ courses }, { languages });
  const site = await openSite(siteWith(definition));
  const draft = () => site.staff("content.open", entry);
  const command = async (...chosen: string[]) => ({
    ...entry,
    languages: chosen,
    revision: (await draft()).state?.revision ?? "",
  });
  let revision: string | null = null;
  return {
    site,
    entry,
    draft,
    command,
    release: (next: CollectionDefinition) => site.release(siteWith(next)),
    read: (language = "en") => site.get(entry.collection, entry.id, { language }, visitor),
    save: async (values: Row, language = "en") => {
      if (revision !== null) revision = (await command()).revision;
      ({ revision } = await site.staff("content.save_draft", {
        ...entry,
        language,
        values,
        revision,
        seo: null,
      }));
    },
    publish: async (...chosen: string[]) => site.staff("content.publish", await command(...chosen)),
    schedule: async (...chosen: string[]) => {
      const at = site.clock.now + 60_000;
      await site.staff("content.schedule", { ...(await command(...chosen)), at });
      return async () => {
        site.clock.now = at;
        await site.settle();
      };
    },
  };
}

it("keeps a live venue through draft edits and review until its replacement goes online", async () => {
  const page = await open(courses(venues));
  await page.save(original);
  await page.publish("en");
  await page.release(courses(["Garden"]));
  await page.save({ venue: "Garden" });
  await page.save({ title: "Summer fair", venue: "Hall" });
  expect(
    await page.site.staff("content.unfinished", { ...page.entry, language: "en" }),
  ).toMatchObject({
    isShown: true,
    paths: [],
  });
  await page.site.staff("content.ask_review", await page.command("en"));
  await page.publish("en");
  expect(await page.read()).toMatchObject({ title: "Summer fair", venue: "Hall" });
  await page.save({ venue: "Garden" });
  await page.publish("en");
  await page.save({ venue: "Hall" });
  await expect(page.publish("en")).rejects.toMatchObject({ code: "invalid", fields: ["venue"] });
  expect(await page.read()).toMatchObject({ venue: "Garden" });
});

it("refuses an old revision before validating a withdrawn choice as a new assignment", async () => {
  const page = await open(courses(venues));
  await page.save(original);
  await page.publish("en");
  await page.release(courses(["Garden"]));
  const stale = await page.command("en");
  await page.site.staff("content.unpublish", stale);
  await expect(page.site.staff("content.publish", stale)).rejects.toMatchObject({
    code: "condition",
  });
  await expect(page.schedule("en")).rejects.toMatchObject({ code: "invalid", fields: ["venue"] });
  await expect(page.publish("en")).rejects.toMatchObject({ code: "invalid", fields: ["venue"] });
  expect(await page.read()).toBeNull();
});

const sessions = (options: string[], maxLength: number) =>
  collection("content", {
    sessions: {
      kind: "list",
      fields: {
        title: { ...title, maxLength },
        venue: { kind: "select", options },
      },
    },
  });
const morning = { id: "a", title: "Morning", venue: "Hall" };
const evening = { id: "b", title: "Evening", venue: "Garden" };

it("shares retired venues by item ID with a new translation but never borrows its words", async () => {
  const page = await open(sessions(venues, 12));
  await page.save({ sessions: [morning, evening] });
  await page.publish("en");
  await page.release(sessions(["Garden"], 5));
  const soir = { ...evening, title: "Soir" };
  await page.save({ sessions: [soir, morning] }, "fr");
  await expect(page.publish("fr")).rejects.toMatchObject({
    problems: [{ path: "sessions.2.title" }],
  });
  const matin = { ...morning, title: "Matin" };
  await page.save({ sessions: [soir, matin] }, "fr");
  await page.publish("fr");
  expect(await page.read("fr")).toMatchObject({ sessions: [soir, matin] });
  expect(await page.read()).toMatchObject({ sessions: [evening, morning] });
  await page.save({ sessions: [matin, soir] }, "fr");
  await page.publish("fr");
  expect(await page.read()).toMatchObject({ sessions: [morning, evening] });
});

it.each(["Hall", "Garden"])(
  "does not give an unnamed replacement the live item's venue after a draft save with %s",
  async (venue) => {
    const page = await open(sessions(venues, 12));
    await page.save({ sessions: [morning] });
    await page.publish("en");
    await page.release(sessions(["Garden"], 12));
    await page.save({ sessions: [{ ...morning, venue }] });
    await page.save({ sessions: [{ title: "Lunch", venue: "Hall" }] });
    await expect(page.publish("en")).rejects.toMatchObject({
      code: "invalid",
      fields: ["sessions"],
    });
    expect(await page.read()).toMatchObject({ sessions: [morning] });
  },
);

it("publishes only the remaining scheduled translation and keeps later work private", async () => {
  const page = await open(sessions(venues, 12));
  await page.save({ sessions: [morning] });
  await page.save({ sessions: [{ ...morning, title: "Matin" }] }, "fr");
  const deliver = await page.schedule("en", "fr");
  await page.save({ sessions: [{ ...morning, title: "Midi" }] }, "fr");
  await page.publish("fr");
  await page.release(sessions(["Garden"], 5));
  await page.save({ sessions: [{ ...morning, venue: "Garden", title: "Lunch" }] });
  await deliver();
  expect(await page.read()).toMatchObject({ sessions: [morning] });
  expect(await page.read("fr")).toMatchObject({ sessions: [{ title: "Midi" }] });
  expect((await page.draft()).languages[0]?.values).toMatchObject({
    sessions: [{ title: "Lunch", venue: "Garden" }],
  });
});

const onlineCourse = (hidden: boolean) =>
  collection(
    "content",
    {
      title: text,
      online: { kind: "boolean" },
      venue: { kind: "select", options: venues, optional: true },
    },
    hidden ? { showIf: { venue: { online: false } } } : {},
  );

it("keeps an invalid hidden venue in the draft and out of the public copy", async () => {
  const page = await open(onlineCourse(true));
  await page.save({ title: "Fair", online: true, venue: "Typo" });
  await page.publish("en");
  await page.release(onlineCourse(false));
  expect(await page.read()).toMatchObject({ venue: null });
  expect((await page.draft()).languages[0]?.values).toMatchObject({ venue: "Typo" });
});

it("stops a plan when an unchecked hidden field becomes visible", async () => {
  const page = await open(onlineCourse(true));
  await page.save({ title: "Fair", online: true, venue: "Typo" });
  const deliver = await page.schedule("en");
  await page.release(onlineCourse(false));
  await deliver();
  expect(await page.read()).toBeNull();
  expect((await page.draft()).state).toMatchObject({
    scheduled: null,
    problem: expect.stringContaining("Venue"),
  });
});

it("checks a newly exposed child even when the scheduled list was approved", async () => {
  const definition = (fields: Fields) =>
    collection("content", {
      sessions: { kind: "list", fields: { title: text, ...fields } },
    });
  const page = await open(definition({ venue: text }));
  await page.save({ sessions: [morning] });
  await page.release(definition({}));
  const deliver = await page.schedule("en");
  await page.release(definition({ venue: { kind: "select", options: ["Garden"] } }));
  await deliver();
  expect(await page.read()).toBeNull();
  expect((await page.draft()).state?.problem).toContain("Venue");
});

it("checks a never published draft against current options and delivers the approved plan instead of a later draft", async () => {
  const page = await open(courses(venues));
  await page.save(original);
  const deliver = await page.schedule("en");
  await page.release(courses(["Garden"]));
  await expect(page.publish("en")).rejects.toMatchObject({ code: "invalid", fields: ["venue"] });
  await page.save({ title: "Lunch", venue: "Garden" });
  await deliver();
  expect(await page.read()).toMatchObject(original);
  expect((await page.draft()).languages[0]?.values).toMatchObject({
    title: "Lunch",
    venue: "Garden",
  });
});

it("keeps the shared facts of a single readable before its first translation", async () => {
  const home = (options: string[]) =>
    collection("single", {
      next: {
        kind: "group",
        fields: { title: { ...title, optional: true }, venue: { kind: "select", options } },
      },
    });
  const page = await open(home(venues));
  await page.save({ next: original });
  await page.publish("en");
  await page.release(home(["Garden"]));
  expect(await page.read("fr")).toMatchObject({ next: { title: null, venue: "Hall" } });
});

it("requires a new publication after a reference changes during the site's check", async () => {
  const definition = (options: string[]) => {
    const site = siteOf({
      clubs: collection("records", { title: text }),
      courses: collection("content", {
        title: text,
        club: { kind: "reference", to: "clubs", optional: true, whenDeleted: "clear" },
        venue: { kind: "select", options },
      }),
    });
    return { ...site, handlers: { ...site.handlers, checks: ["courses"] } };
  };
  let duringCheck: (() => Promise<void>) | undefined;
  const site = await openSite(definition(venues), undefined, [], {
    site: {
      send: async () => {
        await duringCheck?.();
        return Response.json({ ok: [null] });
      },
    },
  });
  const club = await site.create("clubs", { title: "Music" });
  const entry = { collection: "courses", id: "fair" };
  const save = (revision: string | null, values: Row) =>
    site.staff("content.save_draft", {
      ...entry,
      language: "en",
      values,
      revision,
      seo: null,
    });
  const publish = (revision: string) =>
    site.staff("content.publish", { ...entry, languages: ["en"], revision });
  const live = await publish((await save(null, { ...original, club: club.id })).revision);
  await site.release(definition(["Garden"]));
  const edited = await save(live.revision, { title: "Summer fair" });
  duringCheck = async () => {
    duringCheck = undefined;
    await site.delete("clubs", club.id);
  };
  await expect(publish(edited.revision)).rejects.toMatchObject({ code: "condition" });
  const read = () => site.get(entry.collection, entry.id, {}, visitor);
  expect(await read()).toMatchObject({ ...original, club: null });
  await publish(edited.revision);
  expect(await read()).toMatchObject({ title: "Summer fair", venue: "Hall", club: null });
});

it("keeps a withdrawn currency only for the exact amount already online", async () => {
  const fees = (currencies: string[]) =>
    collection("content", {
      title: text,
      fee: { kind: "amount", currencies },
    });
  const page = await open(fees(["GBP", "EUR"]));
  const fee = { $money: [1500, "GBP"] };
  await page.save({ title: "Lunch", fee });
  await page.publish("en");
  await page.release(fees(["EUR"]));
  await page.save({ title: "Dinner", fee });
  await page.publish("en");
  await page.save({ fee: { $money: [1600, "GBP"] } });
  await expect(page.publish("en")).rejects.toMatchObject({ code: "invalid", fields: ["fee"] });
  expect(await page.read()).toMatchObject({ title: "Dinner", fee });
});

it("does not attach old words to a new session aligned by position", async () => {
  const page = await open(sessions(venues, 12));
  await page.save({ sessions: [morning] });
  await page.save({ sessions: [{ title: "Matin" }] }, "fr");
  await page.publish("en", "fr");
  await page.release(sessions(["Garden"], 12));
  await page.save({ sessions: [{ title: "Lunch", venue: "Garden" }] });
  expect(
    await page.site.staff("content.unfinished", { ...page.entry, language: "fr" }),
  ).toMatchObject({
    paths: ["sessions.1.title"],
  });
});

it("matches retired selections inside the same parent even when sessions share an ID", async () => {
  const days = (options: string[]) =>
    collection("content", {
      days: {
        kind: "list",
        fields: {
          sessions: { kind: "list", fields: { venues: { kind: "select", many: true, options } } },
        },
      },
    });
  const day = (id: string, venues: string[]) => ({ id, sessions: [{ id: "lunch", venues }] });
  const page = await open(days(venues));
  const sunday = day("sun", ["Garden"]);
  await page.save({ days: [day("sat", venues), sunday] });
  await page.publish("en");
  await page.release(days(["Garden"]));
  const saturday = day("sat", ["Garden", "Hall"]);
  await page.save({ days: [sunday, saturday] });
  await page.publish("en");
  await page.save({ days: [day("sun", ["Hall"]), saturday] });
  await expect(page.publish("en")).rejects.toMatchObject({
    problems: [{ path: "days.1.sessions.1.venues" }],
  });
  expect(await page.read()).toMatchObject({ days: [sunday, saturday] });
});

it("keeps an oversized list through a reorder but checks unnamed replacements against the new limit", async () => {
  const lineup = (max: number) =>
    collection("content", {
      sessions: { kind: "list", max, fields: { title: text } },
    });
  const page = await open(lineup(2));
  const first = { id: "a", title: "Morning" };
  const second = { id: "b", title: "Evening" };
  await page.save({ sessions: [first, second] });
  await page.publish("en");
  await page.release(lineup(1));
  await page.save({ sessions: [second, first] });
  await page.publish("en");
  await page.save({ sessions: [{ title: "Lunch" }, { title: "Tea" }] });
  await expect(page.publish("en")).rejects.toMatchObject({ problems: [{ path: "sessions" }] });
  expect(await page.read()).toMatchObject({ sessions: [second, first] });
});

it("keeps a shared venue when an existing translation catches up with a new session", async () => {
  const page = await open(sessions(venues, 12));
  const soir = { ...evening, title: "Soir" };
  await page.save({ sessions: [evening] });
  await page.save({ sessions: [soir] }, "fr");
  await page.publish("en", "fr");
  await page.save({ sessions: [evening, morning] });
  await page.publish("en");
  expect(await page.read("fr")).toMatchObject({ sessions: [soir] });

  await page.release(sessions(["Garden"], 5));
  await page.save({ sessions: [soir, morning] }, "fr");
  expect(
    await page.site.staff("content.unfinished", { ...page.entry, language: "fr" }),
  ).toMatchObject({
    paths: ["sessions.2.title"],
  });
  const matin = { ...morning, title: "Matin" };
  await page.save({ sessions: [soir, matin] }, "fr");
  await page.publish("fr");
  expect(await page.read("fr")).toMatchObject({ sessions: [soir, matin] });
});

function importedSessions(page: Awaited<ReturnType<typeof open>>, english: Row, french?: Row) {
  const { collection, id } = page.entry;
  const part = (language: string, session: Row) => ({
    language,
    values: { sessions: [session] },
    seo: { title: null, description: null },
    oldPaths: [],
  });
  const languages = [part("en", english), ...(french ? [part("fr", french)] : [])];
  const entry = { id, languages };
  const batch = { collection, run: crypto.randomUUID() };
  return {
    save: () =>
      page.site.importing("import.save", {
        ...batch,
        entries: [{ entry, source: JSON.stringify(entry) }],
      }),
    check: () =>
      page.site.importing("import.check", {
        collection,
        entries: [entry],
        files: [],
        publish: true,
      }),
    publish: () =>
      page.site.importing("import.publish", {
        ...batch,
        entries: [{ id, languages: languages.map(({ language }) => language), publishedAt: null }],
      }),
  };
}

it("flags a replacement that would empty a published translation during review and import", async () => {
  const page = await open(sessions(venues, 12));
  const matin = { ...morning, title: "Matin" };
  const both = importedSessions(page, morning, matin);
  expect(await both.save()).toEqual([null]);
  expect(await both.publish()).toEqual([null]);
  const replacement = importedSessions(page, evening);
  expect(await replacement.check()).toMatchObject([{ problems: [{ field: "sessions" }] }]);
  expect(await replacement.save()).toEqual([null]);
  await expect(
    page.site.staff("content.ask_review", await page.command("en")),
  ).rejects.toMatchObject({
    problems: [{ path: "sessions.1.title", language: "fr" }],
  });
  expect(await replacement.publish()).toMatchObject([{ isStaffs: false }]);
  expect(await page.read("fr")).toMatchObject({ sessions: [matin] });
});

it("requires the item ID when a reimported translation claims a retired choice", async () => {
  const page = await open(sessions(venues, 12));
  const matin = { ...morning, title: "Matin" };
  const first = importedSessions(page, morning, matin);
  expect(await first.save()).toEqual([null]);
  expect(await first.publish()).toEqual([null]);
  await page.release(sessions(["Garden"], 12));

  const anonymous = importedSessions(
    page,
    { ...morning, venue: "Garden" },
    { title: "Midi", venue: "Hall" },
  );
  expect(await anonymous.check()).toMatchObject([{ problems: [{ field: "sessions" }] }]);
  expect(await anonymous.save()).toMatchObject([{ message: expect.stringContaining("ID") }]);
  expect(await page.read("fr")).toMatchObject({ sessions: [matin] });

  const midi = { ...morning, title: "Midi" };
  const named = importedSessions(page, morning, midi);
  expect(await named.check()).toMatchObject([{ problems: [] }]);
  expect(await named.save()).toEqual([null]);
  expect(await named.publish()).toEqual([null]);
  expect(await page.read("fr")).toMatchObject({ sessions: [midi] });
});
