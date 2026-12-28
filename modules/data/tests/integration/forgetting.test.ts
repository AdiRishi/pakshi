import type { FieldDefinition, Fields } from "@repo/definition";
import { expect, it } from "vitest";

import type { Row } from "../../src/contract/index.ts";
import { dataModule } from "../../src/runtime.ts";
import { collection, creating, openSite, signedInAs, siteOf, text } from "../site.ts";

const day = 86_400_000;

const optional = true;
const translated = true;
const short: FieldDefinition = { kind: "text", optional };
const inEach: FieldDefinition = { kind: "text", optional, translated };
const inBoth = { languages: ["en", "fr"] as const };
const pagesWith = (fields: Fields) => siteOf({ pages: collection("content", fields) }, inBoth);
const listing = { show: "all", where: {}, orderBy: [], limit: 10, cursor: null } as const;
const pages = { ...listing, collection: "pages", language: "en" };

/** A site whose staff write one page. */
async function openPages(fields: Fields) {
  const site = await openSite(pagesWith(fields));
  let revision: string | null = null;
  const entry = { collection: "pages", id: "one" };
  return {
    ...site,
    tidy: () => site.runJob("data.tidy", {}),
    save: async (values: Row, language = "en") => {
      ({ revision } = await site.staff("content.save_draft", {
        ...entry,
        language,
        values,
        revision,
        seo: null,
      }));
    },
    publish: async (languages: readonly string[]) => {
      if (revision === null) throw new Error("Nobody has saved the page.");
      ({ revision } = await site.staff("content.publish", { ...entry, languages, revision }));
    },
    state: async () => (await site.staff("content.open", entry)).state,
  };
}

it("deletes every copy of a removed field's values with the last release that used it", async () => {
  const kept: Fields = { title: short, subtitle: short };
  const original: Fields = {
    lead: short,
    slug: { kind: "slug", from: "lead" },
    note: inEach,
    steps: { kind: "list", optional, fields: { name: text } },
    ...kept,
  };
  const site = await openPages(original);
  const entry = { collection: "pages", id: "one" };
  await site.save({
    title: "Kept",
    lead: "secret",
    subtitle: null,
    steps: [{ name: "private step" }],
  });
  await site.save({ note: "secret" }, "en");
  await site.publish(["en"]);
  const drafts = (search: string | null) => site.staff("content.list", { ...pages, search });
  const published = () =>
    site.list(
      "pages",
      { language: "en", where: { lead: { contains: "secret" } } },
      signedInAs(null),
    );
  expect((await drafts("secret")).items).toMatchObject([
    { id: "one", values: { lead: "secret", note: "secret" } },
  ]);
  expect((await published()).items).toMatchObject([{ id: "one" }]);
  expect(await site.staff("content.versions", entry)).toMatchObject([{ title: "secret" }]);
  site.clock.now += day;
  await site.release(pagesWith(kept));
  site.clock.now += 29 * day;
  await site.tidy();
  expect(await site.get("pages", "one", {}, { release: 1 })).toMatchObject({
    lead: "secret",
    slug: "secret",
    steps: [{ name: "private step" }],
  });
  site.clock.now += 2 * day;
  await site.tidy();
  await expect(site.activate(1)).rejects.toMatchObject({ code: "not_found" });
  await site.release(pagesWith(original));
  expect((await drafts("secret")).items).toEqual([]);
  expect((await published()).items).toEqual([]);
  expect((await drafts(null)).items).toMatchObject([
    { id: "one", values: { title: "Kept", lead: null, note: null } },
  ]);
  const historical = await site.staff("content.open_version", { ...entry, number: 1 });
  const draft = await site.staff("content.open", entry);
  for (const page of [draft, historical]) {
    expect(page.languages[0]?.values).toMatchObject({
      title: "Kept",
      lead: null,
      note: null,
      steps: [],
    });
  }
  expect(draft.addresses).not.toContainEqual(expect.objectContaining({ slug: "secret" }));
  expect(
    (await site.staff("content.versions", entry)).map((version) => version.title),
  ).not.toContain("secret");
  expect(await site.get("pages", { slug: "secret" })).toBeNull();
  expect(await site.get("pages", "one")).toMatchObject({
    title: "Kept",
    lead: null,
    note: null,
    steps: [],
  });
});

it("goes on with the other collections when one of them fails, and fails at the end", async () => {
  const notes = Object.fromEntries(
    // A function takes 127 arguments, and each of these has a place in the draft and in three languages.
    Array.from({ length: 80 }, (_, index) => [`note${index}`, short]),
  );
  const other = collection("records", { name: short });
  const three = { languages: ["en", "fr", "hi"] as const };
  const site = await openSite(
    siteOf({ broken: other, pages: collection("content", notes), visits: other }, three),
  );
  const visit = await site.create("visits", { name: "secret" });
  const draft = { collection: "pages", id: "one" };
  await site.staff("content.save_draft", {
    ...draft,
    seo: null,
    revision: null,
    language: "en",
    values: { note0: "Old title", note79: "secret" },
  });
  const visits = () =>
    site.staff("records.list", { ...listing, collection: "visits", search: "secret" });
  const drafts = (search: string | null) => site.staff("content.list", { ...pages, search });
  expect((await visits()).items).toMatchObject([{ id: visit.id }]);
  expect((await drafts("secret")).items).toMatchObject([
    { id: "one", values: { note0: "Old title" } },
  ]);
  // SQLite keeps a column that a trigger reads.
  await site.rows(`CREATE TRIGGER in_the_way AFTER INSERT ON records_broken
    BEGIN SELECT NEW."name:text"; END`);
  site.clock.now += day;
  await site.release(siteOf({}, three));

  site.clock.now += 31 * day;
  await expect(site.runJob("data.tidy", {})).rejects.toMatchObject({ _tag: "SqlError" });
  await site.rows("DROP TRIGGER in_the_way");
  await site.release(siteOf({ visits: other, pages: collection("content", notes) }, three));
  expect(await site.get("visits", visit.id)).toMatchObject({ name: null });
  expect((await visits()).items).toEqual([]);
  expect((await drafts("secret")).items).toEqual([]);
  expect((await drafts(null)).items).toMatchObject([{ id: "one", values: { note0: null } }]);
  const page = await site.staff("content.open", draft);
  expect(page.languages[0]?.values).toMatchObject({ note0: null, note79: null });
  await site.runJob("data.tidy", {});
});

it("calls no language changed that nobody changed, once a field's values are deleted", async () => {
  const kept: Fields = { title: { kind: "text", translated }, place: text };
  const site = await openPages({ ...kept, note: inEach });
  await site.save({ title: "One", note: "a", place: "Port Louis" }, "en");
  await site.save({ title: "Un", note: "b" }, "fr");
  await site.publish(["en", "fr"]);
  await site.save({ title: "Two" }, "en");
  site.clock.now += day;
  await site.release(pagesWith(kept));
  site.clock.now += 31 * day;
  await site.tidy();

  await site.save({ title: "Three" }, "en");
  expect(await site.state()).toMatchObject({ changed: ["en"], rewritten: ["en"] });
  await site.save({ title: "Deux" }, "fr");
  expect(await site.state()).toMatchObject({ changed: ["en", "fr"], rewritten: ["en", "fr"] });
  await site.save({ title: "Un" }, "fr");
  expect(await site.state()).toMatchObject({ changed: ["en"], rewritten: ["en"] });
  await site.save({ place: "Curepipe" });
  expect(await site.state()).toMatchObject({ changed: ["en", "fr"], rewritten: ["en"] });
});

it("deletes a record for good once it is older than the site keeps it, and no sooner", async () => {
  const site = await openSite(
    siteOf({
      scans: collection("records", { name: text }, { retain: "1 year" }),
      bills: collection("records", { scanId: { kind: "reference", to: "scans" } }),
    }),
  );
  const tidy = async () => {
    await site.runJob("data.tidy", {});
    await site.settle();
  };
  const billed = await site.create("scans", { name: "Billed" });
  await site.create("bills", { scanId: billed.id });
  await site.create("scans", { name: "Old" });
  site.clock.now += 200 * day;
  await site.create("scans", { name: "New" });
  const left = () => site.count("scans");
  const noticed = async () => {
    if (!dataModule.attention) throw new Error("The data module has no notices.");
    return site.during(dataModule.attention);
  };

  // The first ones are 365 days old, which is the whole of 2027, and still inside their year.
  site.clock.now += 165 * day;
  await tidy();
  expect(await left()).toBe(3);

  // One that a bill still needs stays, and doesn't keep the other one with it.
  site.clock.now += day;
  await tidy();
  expect((await site.list("scans")).items).toMatchObject([{ name: "New" }, { name: "Billed" }]);
  expect(await left()).toBe(2);
  expect(await noticed()).toMatchObject([
    {
      opens: { place: "collection", collection: "scans" },
      detail: {
        key: "data.staff.keptLonger",
        values: { count: 1, why: { values: { collection: "Bills" } } },
      },
    },
  ]);
  const trash = await site.staff("records.list", {
    collection: "scans",
    show: "deleted",
    where: {},
    search: null,
    orderBy: [],
    limit: 10,
    cursor: null,
  });
  expect(trash.items).toEqual([]);

  await site.delete("bills", (await site.list("bills")).items[0]?.id ?? "", true);
  await tidy();
  expect(await left()).toBe(1);
  expect(await noticed()).toEqual([]);
});

it("deletes a large number of old records in runs that follow each other", async () => {
  const visits = (retain: string) => collection("records", { name: text }, { retain });
  const site = await openSite(siteOf({ visits: visits("30 days") }));
  for (let made = 0; made < 2100; made += 100)
    await site.write(Array.from({ length: 100 }, () => creating("visits", { name: "x" })));
  site.clock.now += 40 * day;
  await site.create("visits", { name: "New" });
  const left = () => site.count("visits");

  await site.runJob("data.forget", { collection: "visits", after: null, stayed: 0, why: null });
  const remaining = await left();
  expect(remaining).toBeGreaterThan(1);
  expect(remaining).toBeLessThan(2101);
  await site.release(siteOf({ visits: visits("60 days") }));
  await site.settle();
  // The site keeps them for longer since then, also for the run that was waiting.
  expect(await left()).toBe(remaining);
  await site.release(siteOf({ visits: visits("30 days") }));
  await site.runJob("data.tidy", {});
  await site.settle();
  expect(await left()).toBe(1);
  expect((await site.list("visits")).items).toMatchObject([{ name: "New" }]);
});

it("never takes a new release for one that it has forgotten", async () => {
  const notes = (fields: Fields) => siteOf({ notes: collection("records", fields) });
  const site = await openSite(notes({ title: text }));
  await site.release(notes({ title: text, lead: short }));
  // Somebody goes back, and the newest release is the one that is forgotten.
  site.clock.now += day;
  await site.activate(1);
  site.clock.now += 40 * day;
  await site.runJob("data.tidy", {});
  await site.release(notes({ title: text, author: short }));
  expect(await site.create("notes", { title: "Rain", author: "Asha" })).toMatchObject({
    author: "Asha",
  });
});
