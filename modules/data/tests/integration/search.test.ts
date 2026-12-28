import { expect, it } from "vitest";

import { collection, openSite, signedInAs, siteOf, text } from "../site.ts";

const listing = {
  collection: "schools",
  show: "all",
  where: {},
  orderBy: [],
  limit: 10,
  cursor: null,
  total: false,
} as const;

it("finds the same spelling in Studio and in a field, and keeps vowel signs", async () => {
  const site = await openSite(
    siteOf({
      schools: collection("records", { name: text, notes: { kind: "text", staff: "hidden" } }),
    }),
  );
  const examples = [
    ["École du Nord", "ECOLE", "école", "Ecole", "e\u0301CoLe", "col"],
    ["İstanbul Işık", "ISTANBUL", "isik"],
    ["Große Straße", "STRASSE", "grosse"],
    ["दिन", "दिन"],
    ["दीन", "दीन"],
    ["عَلَم", "عَلَم"],
    ["عِلْم", "عِلْم"],
    ['A "B" & C', '"B"'],
  ] as const;
  for (const [name] of examples) await site.create("schools", { name, notes: "Canopy" });
  expect((await site.staff("records.list", { ...listing, search: "canopy" })).items).toEqual([]);
  for (const [name, ...spellings] of examples) {
    for (const search of spellings) {
      const { items } = await site.staff("records.list", { ...listing, search });
      expect(items.map((item) => item.title)).toEqual([name]);
      const found = await site.list("schools", { where: { name: { contains: search } } });
      expect(found.items.map((item) => item.name)).toEqual([name]);
    }
  }
});

it("searches a draft separately from the page and ignores hidden fields", async () => {
  const site = await openSite(
    siteOf({
      schools: collection("content", { name: text, code: { kind: "text", private: true } }),
    }),
  );
  const page = { collection: "schools", id: "here" };
  const save = (revision: string | null, name: string) =>
    site.staff("content.save_draft", {
      ...page,
      language: "en",
      seo: null,
      revision,
      values: { name, code: "Rainfall" },
    });
  const first = await save(null, "École");
  const live = await site.staff("content.publish", {
    ...page,
    languages: ["en"],
    revision: first.revision,
  });
  await save(live.revision, "Universität");
  const searchFor = async (search: string) =>
    (await site.staff("content.list", { ...listing, language: "en", search })).items.map(
      ({ title }) => title,
    );
  expect(await searchFor("universitat")).toEqual(["Universität"]);
  expect(await searchFor("ecole")).toEqual([]);

  const visitor = signedInAs(null);
  const pageFor = (contains: string) =>
    site.count("schools", { where: { name: { contains } } }, visitor);
  expect(await pageFor("ecole")).toBe(1);
  expect(await pageFor("universitat")).toBe(0);
  await expect(
    site.count("schools", { where: { code: { contains: "rainfall" } } }, visitor),
  ).rejects.toMatchObject({ code: "invalid" });
});
