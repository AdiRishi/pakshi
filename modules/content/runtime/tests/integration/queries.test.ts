import type { Change, ContentConfig, Draft, Query, Values } from "@repo/content-contract";
import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { makeContent } from "../../src/index.ts";

const config: ContentConfig = {
  id: "content",
  locales: ["en", "fr"],
  defaultLocale: "en",
  collections: {
    leaders: {
      publishing: true,
      fields: {
        name: { type: "text", localized: true },
        mentor: { type: "reference", collection: "leaders" },
      },
    },
    walks: {
      publishing: true,
      fields: {
        title: { type: "text", localized: true },
        startsAt: { type: "datetime" },
        places: { type: "number" },
        accessible: { type: "boolean" },
        leader: { type: "reference", collection: "leaders" },
        guides: { type: "reference", collection: "leaders", many: true },
      },
      indexes: [["leader", "startsAt"], ["startsAt"]],
    },
  },
};
const content = makeContent(env.DB, config);
const actor = "editor";
const french = { locale: "fr", fallback: true };
const morning = "2027-03-18T10:00:00.000Z";
const afternoon = "2027-03-18T13:00:00.000Z";

beforeEach(async () => {
  await content.initialize();
});
afterEach(() => vi.useRealTimers());

function saved(result: Change) {
  assert(result.status === "saved", JSON.stringify(result));
  return result.draft;
}

function decision({ id, locale, version }: Draft) {
  return { id, locale, version };
}

async function publish(collection: string, data: Values) {
  const draft = saved(await content.save(collection, { locale: "en", data }, actor));
  return saved(await content.publish(collection, decision(draft), actor));
}

it("keeps the same single and ordered references under each build's field names", async () => {
  const lee = await publish("leaders", { name: "Lee" });
  const kim = await publish("leaders", { name: "Kim" });
  const walk = await publish("walks", { leader: lee.id, guides: [kim.id, lee.id] });
  const renamed = makeContent(env.DB, {
    ...config,
    collections: {
      leaders: {
        publishing: true,
        fields: { displayName: { type: "text", key: "name", localized: true } },
      },
      walks: {
        publishing: true,
        fields: {
          host: { type: "reference", collection: "leaders", key: "leader" },
          helpers: { type: "reference", collection: "leaders", many: true, key: "guides" },
        },
        indexes: [["host"]],
      },
    },
  });
  await renamed.initialize();
  const page = await renamed.list("walks", {
    where: { host: lee.id, helpers: kim.id },
    include: { host: true, helpers: true },
  });
  expect(page.items).toMatchObject([
    {
      id: walk.id,
      data: {
        hostId: lee.id,
        host: { data: { displayName: "Lee" } },
        helpersIds: [kim.id, lee.id],
        helpers: [{ data: { displayName: "Kim" } }, { data: { displayName: "Lee" } }],
      },
    },
  ]);
  const draft = await renamed.draft("walks", walk.id, "en");
  assert(draft);
  const edited = saved(
    await renamed.save("walks", { ...draft, data: { host: kim.id, helpers: [lee.id] } }, actor),
  );
  saved(await renamed.publish("walks", edited, actor));
  const previous = await content.list("walks", { where: { leader: kim.id, guides: lee.id } });
  expect(previous.items[0]?.data).toEqual({ leaderId: kim.id, guidesIds: [lee.id] });
});

it("resolves the visible translation before searching and respects an explicit withdrawal", async () => {
  const { id } = await publish("walks", { title: "The harbour" });
  const draft = await content.draft("walks", id, "fr");
  assert(draft);
  const translated = saved(
    await content.save("walks", { ...decision(draft), data: { title: "Le port" } }, actor),
  );
  expect(await content.get("walks", id, { locale: "fr" })).toBeNull();
  expect(await content.get("walks", id, french)).toMatchObject({
    locale: "en",
    data: { title: "The harbour" },
  });
  expect((await content.list("walks", { ...french, where: { title: "Le port" } })).items).toEqual(
    [],
  );

  const live = saved(await content.publish("walks", decision(translated), actor));
  expect(
    (await content.list("walks", { ...french, where: { title: "The harbour" } })).items,
  ).toEqual([]);
  expect((await content.list("walks", french)).items).toMatchObject([
    { locale: "fr", data: { title: "Le port" } },
  ]);

  saved(await content.withdraw("walks", decision(live), actor));
  expect(await content.get("walks", id, french)).toBeNull();
  expect((await content.list("walks", french)).items).toEqual([]);
  expect(await content.get("walks", id, {})).toMatchObject({ data: { title: "The harbour" } });
});

it("hides a withdrawn reference in filters, IDs and included entries without losing guide order", async () => {
  const lee = await publish("leaders", { name: "Lee" });
  const kim = await publish("leaders", { name: "Kim", mentor: lee.id });
  const ali = await publish("leaders", { name: "Ali" });
  const { id } = await publish("walks", {
    leader: lee.id,
    guides: [kim.id, lee.id, ali.id],
    startsAt: morning,
  });
  const schedule: Query = {
    ...french,
    where: { leader: lee.id, startsAt: { gte: morning } },
    orderBy: { startsAt: "asc" },
  };
  const page = await content.list("walks", schedule);
  expect(page.items).toMatchObject([{ id, data: { leaderId: lee.id } }]);
  expect(page.items[0]?.data).not.toHaveProperty("leader");
  const include = { leader: true, guides: true };
  expect(await content.get("walks", id, { ...french, include })).toMatchObject({
    data: { leader: { id: lee.id, locale: "en", data: { name: "Lee" } } },
  });

  saved(await content.withdraw("leaders", decision(lee), actor));
  expect((await content.list("walks", schedule)).items).toEqual([]);
  expect((await content.list("walks", { where: { guides: lee.id } })).items).toEqual([]);
  expect((await content.list("walks", { where: { guides: kim.id }, include })).items).toMatchObject(
    [
      {
        id,
        data: {
          leaderId: null,
          leader: null,
          guidesIds: [kim.id, ali.id],
          guides: [{ data: { name: "Kim", mentorId: null } }, { data: { name: "Ali" } }],
        },
      },
    ],
  );
});

it("applies the site’s fallback policy to public references in a draft preview", async () => {
  const lee = await publish("leaders", { name: "Lee" });
  const walk = saved(
    await content.save(
      "walks",
      {
        locale: "fr",
        data: { title: "Les falaises", leader: lee.id, guides: [lee.id] },
      },
      actor,
    ),
  );
  const grant = await content.issuePreview("walks", decision(walk));
  assert(grant);
  const preview = await content.preview(grant.token);
  expect(preview?.data).toEqual({ title: "Les falaises", leaderId: null, guidesIds: [] });
  const translated = await content.issuePreview("walks", decision(walk));
  assert(translated);
  const fallback = await content.preview(translated.token, true);
  expect(fallback?.data).toEqual({ title: "Les falaises", leaderId: lee.id, guidesIds: [lee.id] });
});

it("indexes the reviewed references when a schedule runs with those fields hidden", async () => {
  const lee = await publish("leaders", { name: "Lee" });
  const kim = await publish("leaders", { name: "Kim" });
  const ali = await publish("leaders", { name: "Ali" });
  const walk = await publish("walks", { leader: lee.id, guides: [lee.id] });
  const reviewed = saved(
    await content.save(
      "walks",
      { ...walk, data: { leader: kim.id, guides: [ali.id, kim.id] } },
      actor,
    ),
  );
  const at = Date.now() + 60_000;
  const scheduled = saved(await content.schedule("walks", { ...reviewed, at }, actor));
  saved(await content.save("walks", { ...scheduled, data: { leader: ali.id } }, actor));
  const limited = makeContent(env.DB, {
    ...config,
    collections: {
      walks: { publishing: true, fields: { title: { type: "text", localized: true } } },
    },
  });
  await limited.initialize();
  vi.setSystemTime(at);
  await limited.drain(async () => true);

  const page = await content.list("walks", { where: { leader: kim.id, guides: ali.id } });
  expect(page.items).toMatchObject([
    { id: walk.id, data: { leaderId: kim.id, guidesIds: [ali.id, kim.id] } },
  ]);
  expect((await content.list("walks", { where: { guides: lee.id } })).items).toEqual([]);
});

it("pages by the requested fields and entry ID across ties and missing values", async () => {
  const a = await publish("walks", { title: "Cove", places: 3, startsAt: morning });
  const b = await publish("walks", { title: "Quay", places: 3, startsAt: morning });
  const c = await publish("walks", { title: "Point", places: 3, startsAt: afternoon });
  const d = await publish("walks", { title: "Jetty", startsAt: morning });
  const e = await publish("walks", { title: "Park", startsAt: afternoon });
  const request: Query = { orderBy: { places: "desc", startsAt: "asc" }, limit: 1 };
  const ids: string[] = [];
  let page = await content.list("walks", request);
  for (let index = 0; index < 5; index++) {
    ids.push(...page.items.map((item) => item.id));
    if (!page.nextCursor) break;
    if (index === 0) saved(await content.withdraw("walks", decision(a.id < b.id ? a : b), actor));
    page = await content.list("walks", { ...request, cursor: page.nextCursor });
  }
  expect(ids).toEqual([...[a.id, b.id].sort(), c.id, d.id, e.id]);
  expect(page.nextCursor).toBeNull();
});

it("refuses a page cursor for a different language, filter, collection or order", async () => {
  await publish("walks", { title: "Cliffs", accessible: true });
  await publish("walks", { title: "Beach", accessible: true });
  const request: Query = { where: { accessible: true }, limit: 1 };
  const { nextCursor } = await content.list("walks", request);
  assert(nextCursor);
  const next = { ...request, cursor: nextCursor };
  await expect(content.list("walks", { ...next, ...french })).rejects.toThrow(/cursor/iu);
  await expect(content.list("walks", { ...next, where: { accessible: false } })).rejects.toThrow(
    /cursor/iu,
  );
  await expect(content.list("walks", { ...next, orderBy: { title: "desc" } })).rejects.toThrow(
    /cursor/iu,
  );
  await expect(content.list("leaders", { cursor: nextCursor })).rejects.toThrow(/cursor/iu);
});
