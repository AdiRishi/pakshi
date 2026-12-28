import type { Fields } from "@repo/definition";
import * as Effect from "effect/Effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { dataModule } from "../../src/runtime.ts";
import { collection, openSite, signedInAs, siteOf, text } from "../site.ts";

const day = 86_400_000;
const later = (days: number) => vi.setSystemTime(Date.now() + days * day);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01") });
});
afterEach(() => vi.useRealTimers());

const note: Fields = { note: { kind: "text", optional: true } };
const entry = { collection: "pages", id: "about" };

it("counts a removed field once per record even when only the approved copy has it", async () => {
  const reviews = (extra: Fields) =>
    siteOf({
      reviews: collection(
        "records",
        {
          quotes: { kind: "list", fields: { author: text, ...extra } },
        },
        { moderated: true },
      ),
    });
  const live = reviews(note);
  const site = await openSite(live);
  for (const author of ["Asha", "Mira"]) {
    const { id } = await site.create("reviews", { quotes: [{ id: "a", author, note: "Old" }] });
    await site.staff("records.approve", { collection: "reviews", id });
    if (author === "Asha") await site.update("reviews", id, { quotes: [{ id: "a", author }] });
  }
  const warning = await site.during(
    dataModule.leavesBehind?.(live, reviews({})) ?? Effect.succeed([]),
  );
  expect(warning).toEqual([{ place: "reviews.quotes.note", entries: 2, isInside: true }]);
});

it("forgets a removed list field in each publication, translation, draft and scheduled copy", async () => {
  const pages = (extra: Fields) =>
    siteOf(
      {
        pages: collection("content", {
          sections: {
            kind: "list",
            fields: {
              name: { kind: "text", translated: true },
              details: { kind: "group", fields: { code: text, ...extra } },
            },
          },
        }),
      },
      { languages: ["en", "fr"] },
    );
  const original = pages({ ...note, remark: { kind: "text", translated: true, optional: true } });
  const site = await openSite(original);
  const save = (revision: string | null, language: string, name: string) =>
    site.staff("content.save_draft", {
      ...entry,
      revision,
      language,
      seo: null,
      values: {
        sections: [
          { id: "intro", name, details: { code: "A", note: "Shared note", remark: "Old " + name } },
        ],
      },
    });
  const english = await save(null, "en", "Welcome");
  const french = await save(english.revision, "fr", "Bienvenue");
  const live = await site.staff("content.publish", {
    ...entry,
    revision: french.revision,
    languages: ["en", "fr"],
  });
  const changed = await save(live.revision, "fr", "Bonjour");
  const plan = await site.staff("content.schedule", {
    ...entry,
    revision: changed.revision,
    languages: ["fr"],
    at: Date.now() + 40 * day,
  });
  const draft = await save(plan.revision, "fr", "Salut");
  later(1);
  await site.release(pages({}));
  later(30);
  await site.runJob("data.tidy", {});
  expect(await site.get("pages", "about", { language: "fr" }, { release: 1 })).toMatchObject({
    sections: [
      { id: "intro", name: "Bienvenue", details: { note: "Shared note", remark: "Old Bienvenue" } },
    ],
  });
  later(1);
  await site.runJob("data.tidy", {});
  await expect(site.activate(1)).rejects.toMatchObject({ code: "not_found" });
  await site.release(original);

  const section = (name: string) => ({
    sections: [{ id: "intro", name, details: { code: "A", note: null, remark: null } }],
  });
  expect(await site.get("pages", "about", { language: "fr" }, signedInAs(null))).toMatchObject(
    section("Bienvenue"),
  );
  expect(
    (await site.staff("content.open_version", { ...entry, number: 1 })).languages,
  ).toMatchObject([{ values: section("Welcome") }, { values: section("Bienvenue") }]);
  expect(
    (await site.staff("content.planned", { ...entry, revision: draft.revision })).languages,
  ).toMatchObject([{ values: section("Bonjour") }]);
  expect((await site.staff("content.open", entry)).languages).toMatchObject([
    { values: section("Welcome") },
    { values: section("Salut") },
  ]);
});

it("retires only the expired block path while another release can still read a renamed field", async () => {
  const entries = (extra: Fields) =>
    siteOf({
      reviews: collection(
        "records",
        {
          parts: {
            kind: "blocks",
            types: { quote: { label: text, ...extra }, source: { label: text, ...note } },
          },
        },
        { moderated: true },
      ),
    });
  const original = entries({ ...note, credit: { kind: "text", optional: true } });
  const site = await openSite(original);
  const review = (label: string) => ({
    parts: [
      { id: "a", type: "quote", label, note: "Expired", credit: "Asha" },
      { id: "b", type: "source", label: "Attribution", note: "Keep" },
    ],
  });
  const { id } = await site.create("reviews", review("Approved"));
  await site.staff("records.approve", { collection: "reviews", id });
  await site.update("reviews", id, review("Pending"));
  later(1);
  await site.release(entries({ author: { kind: "text", renamedFrom: "credit", optional: true } }));
  later(15);
  await site.release(entries({}));
  later(16);
  await site.runJob("data.tidy", {});
  await site.activate(2);
  expect(await site.get("reviews", id)).toMatchObject({
    parts: [{ author: "Asha" }, { note: "Keep" }],
  });
  await site.release(original);
  const expected = (label: string) => ({
    parts: [
      { id: "a", type: "quote", label, note: null, credit: "Asha" },
      { id: "b", type: "source", label: "Attribution", note: "Keep" },
    ],
  });
  expect(await site.get("reviews", id, {}, signedInAs(null))).toMatchObject(expected("Approved"));
  expect(await site.get("reviews", id, { latest: true })).toMatchObject(expected("Pending"));
});

it("removes a child inside quoted rich text without rewriting the other items", async () => {
  const records = (extra: Fields) =>
    siteOf({
      articles: collection("records", {
        body: {
          kind: "richText",
          blocks: { credits: { people: { kind: "list", fields: { name: text, ...extra } } } },
        },
      }),
    });
  const site = await openSite(records(note));
  const document = (first: string | null, second: string | null) => ({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Credits" }] },
      {
        type: "blockquote",
        content: [
          {
            type: "block",
            attrs: {
              id: "by",
              block: "credits",
              values: {
                people: [
                  { id: "a", name: "Asha", note: first },
                  { id: "b", name: "Tom", note: second },
                ],
              },
            },
          },
        ],
      },
    ],
  });
  const { id } = await site.create("articles", {
    body: { $text: { document: document("First", "Second") } },
  });
  later(1);
  await site.release(records({}));
  later(30);
  await site.runJob("data.tidy", {});
  expect(await site.get("articles", id, {}, { release: 1 })).toMatchObject({
    body: { $text: { document: document("First", "Second") } },
  });
  later(1);
  await site.runJob("data.tidy", {});
  await site.release(records(note));
  expect(await site.get("articles", id)).toMatchObject({
    body: { $text: { document: document(null, null) } },
  });
});

it("keeps a searchable group field until a prepared release that needs it expires", async () => {
  const schools = (extra: Fields) =>
    siteOf({
      schools: collection("records", {
        name: text,
        details: { kind: "group", fields: { town: text, ...extra } },
      }),
    });
  const original = schools(note);
  const site = await openSite(original);
  const { id } = await site.create("schools", {
    name: "North",
    details: { town: "Laval", note: "Montreal" },
  });
  later(1);
  await site.release(schools({}));
  later(15);
  const prepared = await site.prepareRelease(original);
  later(16);
  await site.runJob("data.tidy", {});
  expect(await site.get("schools", id, {}, { release: prepared })).toMatchObject({
    details: { town: "Laval", note: "Montreal" },
  });
  later(15);
  await site.runJob("data.tidy", {});
  await site.release(original);
  const find = async (search: string) =>
    (
      await site.staff("records.list", {
        collection: "schools",
        show: "all",
        search,
        where: {},
        orderBy: [],
        limit: 10,
        cursor: null,
      })
    ).items.map(({ title }) => title);
  expect(await site.get("schools", id)).toMatchObject({ details: { town: "Laval", note: null } });
  expect(await find("Montreal")).toEqual([]);
  expect(await find("Laval")).toEqual(["North"]);
});
