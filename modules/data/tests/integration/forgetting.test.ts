import type { FieldDefinition, Fields } from "@repo/definition";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Row } from "../../src/contract/index.ts";
import { publish, saveDraft } from "../../src/index.ts";
import { collection, openSite, siteOf, text } from "../site.ts";

const day = 86_400_000;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
});
afterEach(() => vi.useRealTimers());
const pass = (time: number) => vi.setSystemTime(Date.now() + time);

const optional = true;
const translated = true;
const short: FieldDefinition = { kind: "text", optional };
const inEach: FieldDefinition = { kind: "text", optional, translated };
const inBoth = { languages: ["en", "fr"] as const };
const pagesWith = (fields: Fields) => siteOf({ pages: collection("content", fields) }, inBoth);

/** A site whose staff write one page. */
async function openPages(fields: Fields) {
  const site = await openSite(pagesWith(fields));
  let revision: string | null = null;
  const entry = { collection: "pages", id: "one", seo: {} };
  return {
    ...site,
    tidy: () => site.runJob("data.tidy", {}),
    save: async (values: Row, language: string | null = null) => {
      ({ revision } = await site.during(saveDraft({ ...entry, language, values, revision })));
    },
    publish: async (languages: readonly string[]) => {
      if (revision === null) throw new Error("Nobody has saved the page.");
      await site.during(publish({ ...entry, languages, revision }));
      const [row] = await site.rows("SELECT revision FROM pakshi_entries");
      revision = String(row?.revision);
    },
    state: async () => (await site.rows("SELECT changed, rewritten FROM pakshi_entries"))[0],
  };
}

it("deletes every copy of a removed field's values with the last release that used it", async () => {
  const kept: Fields = { title: text };
  const site = await openPages({
    lead: short,
    slug: { kind: "slug", from: "lead" },
    note: inEach,
    steps: { kind: "list", optional, fields: { name: text } },
    ...kept,
  });
  await site.save({ title: "Kept", lead: "secret", steps: [{ name: "secret" }] });
  await site.save({ note: "secret" }, "en");
  await site.publish(["en"]);
  pass(day);
  await site.release(pagesWith(kept));
  const saved = async () => {
    const tables = ["content_pages", "pakshi_entries", "pakshi_versions", "pakshi_addresses"];
    return JSON.stringify(
      await Promise.all(tables.map((table) => site.rows(`SELECT * FROM ${table}`))),
    );
  };

  pass(29 * day);
  await site.tidy();
  expect(await saved()).toContain("secret");
  pass(2 * day);
  await site.tidy();
  expect(await saved()).not.toContain("secret");
  expect(await site.get("pages", "one")).toMatchObject({ title: "Kept" });
});

it("goes on with the other collections when one of them fails, and fails at the end", async () => {
  const notes = Object.fromEntries(
    // A function takes 127 arguments, and each of these has a place in the draft and in three languages.
    Array.from({ length: 80 }, (_, index) => [`note${index}`, short]),
  );
  const other = collection("records", { name: text });
  const three = { languages: ["en", "fr", "hi"] as const };
  const site = await openSite(
    siteOf({ broken: other, pages: collection("content", notes), visits: other }, three),
  );
  await site.create("visits", { name: "secret" });
  const draft = { collection: "pages", id: "one", seo: {}, revision: null };
  await site.during(saveDraft({ ...draft, language: null, values: { note79: "secret" } }));
  // SQLite keeps a column that a trigger reads.
  await site.rows(`CREATE TRIGGER in_the_way AFTER INSERT ON records_broken
    BEGIN SELECT NEW."name:text"; END`);
  pass(day);
  await site.release(siteOf({}, three));

  pass(31 * day);
  await expect(site.runJob("data.tidy", {})).rejects.toThrow("Failed to execute");
  const left = [
    await site.rows("SELECT * FROM records_visits"),
    await site.rows("SELECT * FROM pakshi_entries"),
  ];
  expect(JSON.stringify(left)).not.toContain("secret");
});

it("calls no language changed that nobody changed, once a field's values are deleted", async () => {
  const kept: Fields = { title: { kind: "text", translated }, place: text };
  const site = await openPages({ ...kept, note: inEach });
  await site.save({ title: "One", note: "a", place: "Port Louis" }, "en");
  await site.save({ title: "Un", note: "b" }, "fr");
  await site.publish(["en", "fr"]);
  await site.save({ title: "Two" }, "en");
  pass(day);
  await site.release(pagesWith(kept));
  pass(31 * day);
  await site.tidy();

  await site.save({ title: "Three" }, "en");
  expect(await site.state()).toEqual({ changed: '["en"]', rewritten: '["en"]' });
  await site.save({ title: "Deux" }, "fr");
  expect(await site.state()).toEqual({ changed: '["en","fr"]', rewritten: '["en","fr"]' });
  await site.save({ title: "Un" }, "fr");
  expect(await site.state()).toEqual({ changed: '["en"]', rewritten: '["en"]' });
  await site.save({ place: "Curepipe" });
  expect(await site.state()).toEqual({ changed: '["en","fr"]', rewritten: '["en"]' });
});
