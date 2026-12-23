import assert from "node:assert/strict";
import { test } from "node:test";

import {
  blocks,
  collection,
  content,
  datetime,
  group,
  reference,
  text,
  type ContentBinding,
  type Entry,
} from "@pakshi/content";
import { defineSite } from "pakshi";
import { createClient } from "pakshi/server";

const config = defineSite({
  modules: {
    calendar: content({
      locales: ["en", "fr"],
      defaultLocale: "en",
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
    }),
  },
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
const runtime: ContentBinding = {
  async contentList(collection, query) {
    assert.equal(collection, "walks");
    assert.deepEqual(query, {
      locale: "fr",
      include: { leader: true },
      where: { startsAt: { gte: start } },
    });
    return { items: [walk], nextCursor: null };
  },
  async contentGet() {
    return null;
  },
  async contentPreview() {
    return null;
  },
};

await test("datetime filters cross RPC as UTC strings and only declared dates are hydrated", async () => {
  const site = createClient(config, runtime);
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
  const site = createClient(config, runtime);
  await assert.rejects(
    // @ts-expect-error JavaScript callers can pass an explicit undefined.
    site.calendar.walks.list({ where: { leader: undefined } }),
    /leader.*undefined/,
  );
});
