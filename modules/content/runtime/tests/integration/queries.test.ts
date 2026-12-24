import type { Query } from "@repo/content-contract";
import { assert, beforeEach, expect, it } from "vitest";

import { open, publishNew, saved, type Collections, type Site } from "../site.ts";

const collections = {
  leaders: {
    fields: {
      name: { type: "text", localized: true },
      mentor: { type: "reference", collection: "leaders" },
    },
  },
  walks: {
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
} as const satisfies Collections;
const french = { locale: "fr", fallback: true };
const morning = "2027-03-18T10:00:00.000Z";
const afternoon = "2027-03-18T13:00:00.000Z";

let site: Site;
beforeEach(async () => {
  site = await open(collections);
});
const publish = (collection: string, data: Parameters<typeof publishNew>[2]) =>
  publishNew(site, collection, data);

it("keeps the same single and ordered references under each build's field names", async () => {
  const lee = await publish("leaders", { name: "Lee" });
  const kim = await publish("leaders", { name: "Kim" });
  const walk = await publish("walks", { leader: lee.id, guides: [kim.id, lee.id] });
  const renamed = await open(
    {
      leaders: { fields: { displayName: { type: "text", key: "name", localized: true } } },
      walks: {
        fields: {
          host: { type: "reference", collection: "leaders", key: "leader" },
          helpers: { type: "reference", collection: "leaders", many: true, key: "guides" },
        },
        indexes: [["host"]],
      },
    },
    { hides: true },
  );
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
  const draft = await renamed.draft("walks", walk.id);
  assert(draft);
  const edited = await saved(
    renamed.save("walks", { ...draft, data: { host: kim.id, helpers: [lee.id] } }),
  );
  await saved(renamed.publish("walks", edited));
  const previous = await site.list("walks", { where: { leader: kim.id, guides: lee.id } });
  expect(previous.items[0]?.data).toEqual({ leaderId: kim.id, guidesIds: [lee.id] });
});

it("resolves the visible translation before searching and respects an explicit withdrawal", async () => {
  const { id } = await publish("walks", { title: "The harbour" });
  const draft = await site.draft("walks", id, "fr");
  assert(draft);
  const translated = await saved(site.save("walks", { ...draft, data: { title: "Le port" } }));
  expect(await site.get("walks", id, { locale: "fr" })).toBeNull();
  expect(await site.get("walks", id, french)).toMatchObject({
    locale: "en",
    data: { title: "The harbour" },
  });
  const find = (title: string) => site.list("walks", { ...french, where: { title } });
  expect((await find("Le port")).items).toEqual([]);

  const live = await saved(site.publish("walks", translated));
  expect((await find("The harbour")).items).toEqual([]);
  expect((await site.list("walks", french)).items).toMatchObject([
    { locale: "fr", data: { title: "Le port" } },
  ]);

  await saved(site.withdraw("walks", live));
  expect(await site.get("walks", id, french)).toBeNull();
  expect((await site.list("walks", french)).items).toEqual([]);
  expect(await site.get("walks", id)).toMatchObject({ data: { title: "The harbour" } });
});

it("gives each entry its own references when several are listed together", async () => {
  const lee = await publish("leaders", { name: "Lee" });
  const kim = await publish("leaders", { name: "Kim", mentor: lee.id });
  const first = await publish("walks", { title: "A", leader: lee.id, guides: [kim.id, lee.id] });
  const second = await publish("walks", { title: "B", leader: kim.id, guides: [lee.id] });
  const third = await publish("walks", { title: "C" });
  const { items } = await site.list("walks", {
    orderBy: { title: "asc" },
    include: { leader: true },
  });
  expect(items.map(({ id }) => id)).toEqual([first.id, second.id, third.id]);
  expect(items.map(({ data }) => data)).toMatchObject([
    { leaderId: lee.id, leader: { data: { name: "Lee" } }, guidesIds: [kim.id, lee.id] },
    { leaderId: kim.id, leader: { data: { mentorId: lee.id } }, guidesIds: [lee.id] },
    { leaderId: null, leader: null, guidesIds: [] },
  ]);
  const drafts = await site.drafts("walks", { locale: "en" });
  expect(Object.fromEntries(drafts.items.map(({ id, live }) => [id, live?.data.guides]))).toEqual({
    [first.id]: [kim.id, lee.id],
    [second.id]: [lee.id],
    [third.id]: undefined,
  });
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
  const page = await site.list("walks", schedule);
  expect(page.items).toMatchObject([{ id, data: { leaderId: lee.id } }]);
  expect(page.items[0]?.data).not.toHaveProperty("leader");
  const include = { leader: true, guides: true };
  expect(await site.get("walks", id, { ...french, include })).toMatchObject({
    data: { leader: { id: lee.id, locale: "en", data: { name: "Lee" } } },
  });

  await saved(site.withdraw("leaders", lee));
  expect((await site.list("walks", schedule)).items).toEqual([]);
  expect((await site.list("walks", { where: { guides: lee.id } })).items).toEqual([]);
  expect((await site.list("walks", { where: { guides: kim.id }, include })).items).toMatchObject([
    {
      id,
      data: {
        leaderId: null,
        leader: null,
        guidesIds: [kim.id, ali.id],
        guides: [{ data: { name: "Kim", mentorId: null } }, { data: { name: "Ali" } }],
      },
    },
  ]);
});

it("applies the site’s fallback policy to public references in a draft preview", async () => {
  const lee = await publish("leaders", { name: "Lee" });
  const walk = await saved(
    site.save("walks", {
      locale: "fr",
      data: { title: "Les falaises", leader: lee.id, guides: [lee.id] },
    }),
  );
  const token = async () => {
    const grant = await site.issuePreview("walks", walk);
    assert(grant.status === "issued");
    return grant.token;
  };
  expect((await site.preview(await token()))?.data).toEqual({
    title: "Les falaises",
    leaderId: null,
    guidesIds: [],
  });
  expect((await site.preview(await token(), true))?.data).toEqual({
    title: "Les falaises",
    leaderId: lee.id,
    guidesIds: [lee.id],
  });
});

it("pages by the requested fields and entry ID across ties and missing values", async () => {
  const a = await publish("walks", { title: "Cove", places: 3, startsAt: morning });
  const b = await publish("walks", { title: "Quay", places: 3, startsAt: morning });
  const c = await publish("walks", { title: "Point", places: 3, startsAt: afternoon });
  const d = await publish("walks", { title: "Jetty", startsAt: morning });
  const e = await publish("walks", { title: "Park", startsAt: afternoon });
  const request: Query = { orderBy: { places: "desc", startsAt: "asc" }, limit: 1 };
  const ids: string[] = [];
  let page = await site.list("walks", request);
  for (let index = 0; index < 5; index++) {
    ids.push(...page.items.map((item) => item.id));
    if (!page.nextCursor) break;
    if (index === 0) await saved(site.withdraw("walks", ids[0] === a.id ? a : b));
    page = await site.list("walks", { ...request, cursor: page.nextCursor });
  }
  expect(ids).toEqual([...[a.id, b.id].sort(), c.id, d.id, e.id]);
  expect(page.nextCursor).toBeNull();
});

it("refuses a page cursor for a different language, filter, collection or order", async () => {
  await publish("walks", { title: "Cliffs", accessible: true });
  await publish("walks", { title: "Beach", accessible: true });
  const request: Query = { where: { accessible: true }, limit: 1 };
  const { nextCursor } = await site.list("walks", request);
  assert(nextCursor);
  const next = { ...request, cursor: nextCursor };
  for (const other of [
    { ...next, ...french },
    { ...next, where: { accessible: false } },
    { ...next, orderBy: { title: "desc" } },
  ] as const)
    await expect(site.list("walks", other)).rejects.toThrow(/cursor/iu);
  await expect(site.list("leaders", { cursor: nextCursor })).rejects.toThrow(/cursor/iu);
});

it("names what is wrong with a query instead of answering a broader one", async () => {
  const lee = await publish("leaders", { name: "Lee" });
  const refused: readonly (readonly [Query, RegExp])[] = [
    [{ where: { colour: "red" } }, /walks\.colour/u],
    [{ where: { places: "3" } }, /walks\.places.*type/u],
    [{ where: { leader: { gte: lee.id } } }, /walks\.leader.*ID/u],
    [{ orderBy: { guides: "asc" } }, /walks\.guides/u],
    [{ orderBy: { leader: "asc" } }, /walks\.leader/u],
    [{ include: { title: true } }, /walks\.title/u],
    [{ locale: "de" }, /"de"/u],
  ];
  for (const [query, message] of refused)
    await expect(site.list("walks", query)).rejects.toThrow(message);
  await expect(site.list("trails")).rejects.toThrow(/trails/u);
});
