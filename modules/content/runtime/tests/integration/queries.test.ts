import type { Query } from "@repo/content-contract";
import { assert, beforeEach, expect, it } from "vitest";

import { open, publishNew, saved, type Collections, type Site } from "../site.ts";

const collections = {
  leaders: { fields: { name: { type: "text", localized: true } } },
  walks: {
    fields: {
      title: { type: "text", localized: true },
      startsAt: { type: "datetime" },
      places: { type: "number" },
      leader: { type: "reference", collection: "leaders" },
      guides: { type: "reference", collection: "leaders", many: true },
    },
  },
} as const satisfies Collections;
const french = { locale: "fr", fallback: true };

let site: Site;
beforeEach(async () => {
  site = await open(collections);
});
const publish = (collection: string, data: Parameters<typeof publishNew>[2]) =>
  publishNew(site, collection, data);

it("falls back to the default language until a translation is published or withdrawn", async () => {
  const { id } = await publish("walks", { title: "The harbour" });
  const draft = await site.draft("walks", id, "fr");
  assert(draft);
  const translated = await saved(site.save("walks", { ...draft, data: { title: "Le port" } }));
  const titles = async (title: string) =>
    (await site.list("walks", { ...french, where: { title } })).items.map(({ data }) => data.title);
  expect(await site.get("walks", id, { locale: "fr" })).toBeNull();
  expect(await titles("The harbour")).toEqual(["The harbour"]);
  expect(await titles("Le port")).toEqual([]);

  const live = await saved(site.publish("walks", translated));
  expect(await titles("The harbour")).toEqual([]);
  expect(await titles("Le port")).toEqual(["Le port"]);

  await saved(site.withdraw("walks", live));
  expect((await site.list("walks", french)).items).toEqual([]);
  expect(await site.get("walks", id)).toMatchObject({ data: { title: "The harbour" } });
});

it("gives each listed entry its own references, without those that were withdrawn", async () => {
  const lee = await publish("leaders", { name: "Lee" });
  const kim = await publish("leaders", { name: "Kim" });
  const ali = await publish("leaders", { name: "Ali" });
  await publish("walks", { title: "A", leader: lee.id, guides: [kim.id, lee.id, ali.id] });
  await publish("walks", { title: "B", leader: kim.id, guides: [lee.id] });
  const query = { orderBy: { title: "asc" }, include: { leader: true, guides: true } } as const;
  expect((await site.list("walks", query)).items.map(({ data }) => data)).toMatchObject([
    {
      leader: { data: { name: "Lee" } },
      guidesIds: [kim.id, lee.id, ali.id],
      guides: [{ data: { name: "Kim" } }, { data: { name: "Lee" } }, { data: { name: "Ali" } }],
    },
    { leader: { data: { name: "Kim" } }, guidesIds: [lee.id] },
  ]);

  await saved(site.withdraw("leaders", lee));
  expect((await site.list("walks", query)).items.map(({ data }) => data)).toMatchObject([
    { leaderId: null, leader: null, guidesIds: [kim.id, ali.id] },
    { leaderId: kim.id, guidesIds: [], guides: [] },
  ]);
  expect((await site.list("walks", { where: { leader: lee.id } })).items).toEqual([]);
  expect((await site.list("walks", { where: { guides: lee.id } })).items).toEqual([]);
});

it("filters by any condition, and never through an entry that visitors cannot see", async () => {
  const lee = await publish("leaders", { name: "Lee" });
  const kim = await publish("leaders", { name: "Kim" });
  await publish("walks", { title: "Harbour loop", places: 3, leader: lee.id, guides: [lee.id] });
  await publish("walks", { title: "Hill climb", places: 8, leader: kim.id, guides: [kim.id] });
  await publish("walks", { title: "Old harbour", places: 12 });
  const titles = async (where: NonNullable<Query["where"]>) =>
    (await site.list("walks", { where, orderBy: { title: "asc" } })).items.map(
      ({ data }) => data.title,
    );
  expect(await titles({ title: { contains: "HARBOUR" } })).toEqual(["Harbour loop", "Old harbour"]);
  expect(await titles({ places: { gt: 3, lt: 12 } })).toEqual(["Hill climb"]);
  expect(await titles({ places: { in: [3, 12] } })).toEqual(["Harbour loop", "Old harbour"]);
  expect(await titles({ leader: { in: [lee.id, kim.id] } })).toEqual([
    "Harbour loop",
    "Hill climb",
  ]);
  expect(await titles({ leader: null })).toEqual(["Old harbour"]);

  await saved(site.withdraw("leaders", lee));
  expect(await titles({ leader: { in: [lee.id, kim.id] } })).toEqual(["Hill climb"]);
  expect(await titles({ guides: { in: [lee.id, kim.id] } })).toEqual(["Hill climb"]);
  expect(await titles({ leader: null })).toEqual(["Harbour loop", "Old harbour"]);
  expect(await titles({ guides: { empty: true } })).toEqual(["Harbour loop", "Old harbour"]);
});

it("pages through every entry once across ties and missing values", async () => {
  const morning = "2027-03-18T10:00:00.000Z";
  const afternoon = "2027-03-18T13:00:00.000Z";
  const tied = [
    (await publish("walks", { places: 3, startsAt: morning })).id,
    (await publish("walks", { places: 3, startsAt: morning })).id,
  ].sort();
  const third = await publish("walks", { places: 3, startsAt: afternoon });
  const unknown = await publish("walks", { startsAt: morning });
  const request: Query = { orderBy: { places: "desc", startsAt: "asc" }, limit: 1 };
  const ids: string[] = [];
  let page = await site.list("walks", request);
  ids.push(...page.items.map(({ id }) => id));
  while (page.nextCursor && ids.length < 5) {
    page = await site.list("walks", { ...request, cursor: page.nextCursor });
    ids.push(...page.items.map(({ id }) => id));
  }
  expect(ids).toEqual([...tied, third.id, unknown.id]);
});

it("exports the drafts that a search finds, with the names of what they point at", async () => {
  const draft = (collection: string, data: Parameters<typeof publishNew>[2]) =>
    saved(site.save(collection, { locale: "en", data }));
  const lee = await draft("leaders", { name: "Lee" });
  const live = await publish("walks", { title: "Harbour loop", places: 3 });
  await saved(site.save("walks", { ...live, data: { title: "Harbour loop", places: 8 } }));
  await draft("walks", { title: "Old harbour", leader: lee.id });
  await draft("walks", { title: "Hill climb" });
  const csv = await site.download({
    collection: "walks",
    locale: "en",
    q: "harbour",
    language: "en",
    timeZone: "UTC",
  });
  const [heading, ...rows] = csv.trimEnd().split("\r\n");
  expect(heading).toBe(
    '"Title","Starts at (UTC)","Places","Leader","Guides","Published","Last changed (UTC)","ID"',
  );
  expect(rows.toSorted().map((row) => row.split(",").slice(0, 6))).toEqual([
    ['"Harbour loop"', "", "8", "", "", "true"],
    ['"Old harbour"', "", "", '"Lee"', "", "false"],
  ]);
});
