import type { Fields } from "@repo/definition";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import type { Row } from "../../src/contract/index.ts";
import { dataModule } from "../../src/runtime.ts";
import { collection, openSite, signedInAs, siteOf, text } from "../site.ts";

const day = 86_400_000;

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
    at: site.clock.now + 40 * day,
  });
  const draft = await save(plan.revision, "fr", "Salut");
  site.clock.now += day;
  await site.release(pages({}));
  site.clock.now += 30 * day;
  await site.runJob("data.tidy", {});
  expect(await site.get("pages", "about", { language: "fr" }, { release: 1 })).toMatchObject({
    sections: [
      { id: "intro", name: "Bienvenue", details: { note: "Shared note", remark: "Old Bienvenue" } },
    ],
  });
  site.clock.now += day;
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
  site.clock.now += day;
  await site.release(entries({ author: { kind: "text", renamedFrom: "credit", optional: true } }));
  site.clock.now += 15 * day;
  await site.release(entries({}));
  site.clock.now += 16 * day;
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
  site.clock.now += day;
  await site.release(records({}));
  site.clock.now += 30 * day;
  await site.runJob("data.tidy", {});
  expect(await site.get("articles", id, {}, { release: 1 })).toMatchObject({
    body: { $text: { document: document("First", "Second") } },
  });
  site.clock.now += day;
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
  site.clock.now += day;
  await site.release(schools({}));
  site.clock.now += 15 * day;
  const prepared = await site.prepareRelease(original);
  site.clock.now += 16 * day;
  await site.runJob("data.tidy", {});
  expect(await site.get("schools", id, {}, { release: prepared })).toMatchObject({
    details: { town: "Laval", note: "Montreal" },
  });
  site.clock.now += 15 * day;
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

it("allows a migrated article but refuses to bring back a retired block, even inside a quote", async () => {
  const articles = (types: Readonly<Record<string, Fields>>) =>
    siteOf({
      articles: collection("records", {
        sections: { kind: "blocks", types },
        body: { kind: "richText", blocks: types },
        metadata: { kind: "json" },
      }),
    });
  const caption = { words: text };
  const byline = { words: text };
  const site = await openSite(articles({ caption, byline }));
  const sections = (type: string) => [{ id: "first", type, words: "By the sea" }];
  const body = (block: string) => ({
    $text: {
      document: {
        type: "doc",
        content: [
          {
            type: "blockquote",
            content: [
              {
                type: "block",
                attrs: { id: "one", block, values: { words: "Asha" } },
              },
            ],
          },
        ],
      },
    },
  });
  const { id } = await site.create("articles", {
    sections: sections("caption"),
    body: body("caption"),
    metadata: { $json: body("caption") },
  });
  await expect(site.prepareRelease(articles({ byline }))).rejects.toMatchObject({
    code: "invalid",
    message: expect.stringMatching(/articles\.sections.*Migrate.*articles\.body.*Migrate/su),
  });
  expect(await site.get("articles", id)).toMatchObject({
    sections: sections("caption"),
    body: body("caption"),
  });
  const migrated = { sections: sections("byline"), body: body("byline") };
  await site.update("articles", id, migrated);
  await site.release(articles({ byline }));
  const write = (values: Row) =>
    site.write([{ change: "update", collection: "articles", id, values, if: null }], {
      release: 1,
    });
  await write(migrated);
  await expect(write({ sections: sections("caption") })).rejects.toMatchObject({
    code: "invalid",
    problems: [{ path: "sections.1" }],
  });
  await expect(write({ body: body("caption") })).rejects.toMatchObject({
    code: "invalid",
    problems: [{ path: "body.1" }],
  });
  expect(await site.get("articles", id)).toMatchObject(migrated);
});

it("keeps approved details with the same guest and party when an older writer reorders them", async () => {
  const bookings = (extra: Fields) => {
    const guest = { name: text, ...extra };
    return siteOf({
      bookings: collection(
        "records",
        {
          parties: {
            kind: "list",
            fields: {
              guests: { kind: "blocks", types: { speaker: guest, visitor: guest } },
            },
          },
        },
        { moderated: true },
      ),
    });
  };
  const site = await openSite(bookings({}));
  const current = bookings({
    venue: { kind: "select", options: ["Hall", "Garden"], optional: true },
  });
  await site.release(current);
  const a = { id: "a", guests: [{ id: "one", type: "speaker", name: "Asha" }] };
  const b = { id: "b", guests: [{ id: "one", type: "speaker", name: "Tom" }] };
  const { id } = await site.create("bookings", {
    parties: [
      { id: "a", guests: [{ ...a.guests[0], venue: "Hall" }] },
      { id: "b", guests: [{ ...b.guests[0], venue: "Garden" }] },
    ],
  });
  const approve = (release: number) =>
    site.staff("records.approve", { collection: "bookings", id }, { release });
  await approve(2);
  const replace = (parties: Row[]) =>
    site.write([{ change: "update", collection: "bookings", id, values: { parties }, if: null }], {
      release: 1,
    });
  for (const invalid of [
    [a, a],
    [{ ...a, id: "" }],
    [{ ...a, guests: [...a.guests, ...b.guests] }],
  ])
    await expect(replace(invalid)).rejects.toMatchObject({ code: "invalid", fields: ["parties"] });
  await replace([b, a]);
  await approve(1);
  const read = () => site.get("bookings", id, {}, signedInAs(null));
  expect(await read()).toMatchObject({
    parties: [
      { id: "b", guests: [{ name: "Tom", venue: "Garden" }] },
      { id: "a", guests: [{ name: "Asha", venue: "Hall" }] },
    ],
  });
  await replace([
    { id: "a", guests: [{ ...a.guests[0], type: "visitor" }] },
    { ...b, id: "c" },
  ]);
  await approve(1);
  expect(await read()).toMatchObject({
    parties: [
      { id: "a", guests: [{ type: "visitor", venue: null }] },
      { id: "c", guests: [{ name: "Tom", venue: null }] },
    ],
  });
});

it("only carries a hidden amount into the same block of an older writer's text", async () => {
  const ticket: Fields = { cost: { kind: "money", currency: "GBP" } };
  const shows = (extra: Fields) =>
    siteOf({
      shows: collection("records", {
        story: { kind: "richText", blocks: { ticket, pass: ticket } },
        ...extra,
      }),
    });
  const site = await openSite(shows({}));
  const story = (id: string, block: string, cost: Row) => ({
    $text: {
      document: {
        type: "doc",
        content: [{ type: "block", attrs: { id, block, values: { cost } } }],
      },
    },
  });
  const original = story("one", "ticket", { $money: [2500, "GBP"] });
  const { id } = await site.create("shows", { story: original });
  await site.release(shows(note));
  const write = (item: string, block: string) =>
    site.write(
      [
        {
          change: "update",
          collection: "shows",
          id,
          if: null,
          values: { story: story(item, block, { $money: null }) },
        },
      ],
      { release: 1 },
    );
  await write("one", "ticket");
  await expect(write("two", "ticket")).rejects.toMatchObject({ code: "not_allowed" });
  await expect(write("one", "pass")).rejects.toMatchObject({ code: "not_allowed" });
  expect(await site.get("shows", id)).toMatchObject({ story: original });
});
