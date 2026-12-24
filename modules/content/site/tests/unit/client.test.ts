import assert from "node:assert/strict";
import { test } from "node:test";

import { content, type Entry } from "@pakshi/content";
import { blocks, collection, datetime, defineSite, group, reference, text } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

const config = defineSite({
  collections: {
    walks: collection({
      publishing: true,
      fields: {
        title: text({ required: true, localized: true }),
        startsAt: datetime({ required: true }),
        leader: reference("leaders"),
        note: text(),
        body: blocks({ stop: { meeting: group({ at: datetime() }) } }),
      },
    }),
    leaders: collection({ publishing: true, fields: { joined: datetime() } }),
  },
  modules: { calendar: content({ locales: ["en", "fr"], defaultLocale: "en" }) },
});

const start = "2026-12-21T07:00:00.000Z";
const walk: Entry = {
  collection: "walks",
  id: "harbour",
  locale: "fr",
  revision: "r2",
  data: {
    title: start,
    note: null,
    startsAt: start,
    body: [{ type: "stop", data: { meeting: { at: "2026-12-21T08:00:00.000Z" } } }],
    leaderId: "ada",
    leader: {
      collection: "leaders",
      id: "ada",
      locale: "fr",
      revision: "r1",
      data: { joined: "2024-01-01T00:00:00.000Z" },
    },
  },
};
const runtime: RuntimeBinding = {
  async invoke({ module, operation, input }) {
    assert.deepEqual([module, operation], ["content", "list"]);
    assert.deepEqual(input, {
      collection: "walks",
      query: {
        locale: "fr",
        include: { leader: true },
        where: { startsAt: { gte: start } },
      },
    });
    return { items: [walk], nextCursor: null };
  },
  request: async () => new Response(null, { status: 404 }),
};

await test("datetime filters cross RPC as UTC strings and only declared dates are hydrated", async () => {
  const site = createClient(config, { PAKSHI: runtime });
  const page = await site.calendar.walks.list({
    locale: "fr",
    include: { leader: true },
    where: { startsAt: { gte: new Date("2026-12-21T18:00:00+11:00") } },
  });
  const data = page.items[0]?.data;
  assert.equal(data?.title, start);
  assert.equal(data?.note, undefined);
  assert.equal(data?.startsAt.toISOString(), start);
  assert.equal(data?.leader?.data.joined?.getUTCFullYear(), 2024);
  assert.equal(data?.body?.[0]?.data.meeting?.at?.getUTCHours(), 8);
});

await test("an undefined filter cannot silently turn a targeted query into a full list", async () => {
  const site = createClient(config, { PAKSHI: runtime });
  await assert.rejects(
    // @ts-expect-error JavaScript callers can pass an explicit undefined.
    site.calendar.walks.list({ where: { leader: undefined } }),
    /leader.*undefined/,
  );
});

await test("a draft change sends dates and cleared fields, and reads back typed references", async () => {
  const draft = {
    collection: "walks",
    id: "harbour",
    locale: "en",
    version: "v2",
    updatedAt: Date.parse(start),
    scheduledAt: null,
    live: null,
    data: { title: "Harbour", startsAt: start, leader: "ada" },
  };
  const PAKSHI: typeof runtime = {
    ...runtime,
    async invoke({ operation, input }) {
      assert.equal(operation, "save");
      assert.deepEqual(input, {
        collection: "walks",
        locale: "en",
        target: { id: "harbour", version: "v1" },
        values: { startsAt: start, note: null },
      });
      return { status: "saved", draft };
    },
  };
  const site = createClient(config, { PAKSHI });
  const result = await site.calendar.walks.drafts.update("harbour", {
    version: "v1",
    changes: { startsAt: new Date(start), note: null, title: undefined },
  });
  assert(result.status === "saved");
  assert.equal(result.draft.version, "v2");
  assert.equal(result.draft.published, false);
  assert.equal(result.draft.updatedAt.toISOString(), start);
  assert.deepEqual(result.draft.data, {
    title: "Harbour",
    startsAt: new Date(start),
    leaderId: "ada",
  });
});

await test("a loop over all entries passes its query on with every page", async () => {
  const queries: unknown[] = [];
  const pages: RuntimeBinding = {
    ...runtime,
    async invoke({ input }) {
      queries.push(input);
      const last = queries.length === 2;
      return { items: [walk, walk], nextCursor: last ? null : "next" };
    },
  };
  const site = createClient(config, { PAKSHI: pages });
  const starts = [];
  const query = { locale: "fr", fallback: true, orderBy: { startsAt: "asc" } } as const;
  for await (const { data } of site.calendar.walks.all(query)) starts.push(data.startsAt.getTime());
  assert.deepEqual(starts, Array(4).fill(Date.parse(start)));
  assert.deepEqual(queries, [
    { collection: "walks", query: { ...query, limit: 100 } },
    { collection: "walks", query: { ...query, limit: 100, cursor: "next" } },
  ]);
});
