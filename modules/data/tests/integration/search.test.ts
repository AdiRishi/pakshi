import { watched } from "@repo/testing/watched-storage";
import { expect, it } from "vitest";

import { publish, saveDraft } from "../../src/index.ts";
import { listEntries } from "../../src/studio/entries/list.ts";
import { listRecords } from "../../src/studio/records/list.ts";
import { collection, creating, openSite, signedInAs, siteOf, text } from "../site.ts";

const listing = {
  collection: "schools",
  show: "all",
  where: {},
  orderBy: [],
  limit: 10,
  cursor: null,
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
  expect((await site.during(listRecords({ ...listing, search: "canopy" }))).items).toEqual([]);
  for (const [name, ...spellings] of examples) {
    for (const search of spellings) {
      const { items } = await site.during(listRecords({ ...listing, search }));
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
  const page = { collection: "schools", id: "here", language: "en", seo: {} };
  const save = (revision: string | null, name: string) =>
    site.during(saveDraft({ ...page, revision, values: { name, code: "Rainfall" } }));
  const first = await save(null, "École");
  await site.during(publish({ ...page, languages: ["en"], revision: first.revision }));
  const [live] = await site.rows("SELECT revision FROM pakshi_entries");
  await save(String(live?.revision), "Universität");
  const searchFor = async (search: string) =>
    (await site.during(listEntries({ ...listing, language: "en", search }))).items.map(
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

it("reads only a few rows to find a rare name or the cheapest prices", async () => {
  let read = 0;
  const site = await openSite(
    siteOf(
      {
        schools: collection("records", {
          name: text,
          price: { kind: "price", currencies: ["GBP", "INR"] },
        }),
      },
      { payments: { currencies: { GBP: "stripe", INR: "razorpay" } } },
    ),
    (real) =>
      watched(real, {
        after: ({ rowsRead }) => {
          read += rowsRead;
        },
      }),
  );
  const price = { GBP: { $money: [200, "GBP"] }, INR: { $money: [19000, "INR"] } };
  await site.create("schools", { name: "École de Montmartre", price });
  const higher = { GBP: { $money: [300, "GBP"] }, INR: { $money: [20000, "INR"] } };
  for (let page = 0; page < 5; page += 1)
    await site.write(
      Array.from({ length: 50 }, (_, index) =>
        creating("schools", { name: `London ${page} ${index}`, price: higher }),
      ),
    );
  read = 0;
  const search = "montmartre";
  const studio = await site.during(listRecords({ ...listing, search }));
  const found = await site.list("schools", { where: { name: { contains: search } } });
  const cheapest = await site.list("schools", {
    currency: "INR",
    orderBy: [["price", "asc"]],
    limit: 1,
  });
  for (const row of [studio.items[0]?.title, found.items[0]?.name, cheapest.items[0]?.name])
    expect(row).toBe("École de Montmartre");
  expect(read).toBeLessThan(100);
});

it("looks up a rare title before sorting drafts or published pages by date", async () => {
  let read = 0;
  const site = await openSite(siteOf({ schools: collection("content", { name: text }) }), (real) =>
    watched(real, {
      after: ({ rowsRead }) => {
        read += rowsRead;
      },
    }),
  );
  for (let index = 0; index < 120; index += 1) {
    const page = { collection: "schools", id: `course-${index}` };
    const name = index === 1 ? "École de Montmartre" : `London ${index}`;
    const { revision } = await site.during(
      saveDraft({ ...page, revision: null, values: { name }, language: "en" }),
    );
    await site.during(publish({ ...page, revision, languages: ["en"] }));
  }
  read = 0;
  const search = "montmartre";
  const studio = await site.during(listEntries({ ...listing, language: "en", search }));
  const online = await site.list("schools", { where: { name: { contains: search } } });
  expect(studio.items.map(({ title }) => title)).toEqual(["École de Montmartre"]);
  expect(online.items.map(({ name }) => name)).toEqual(["École de Montmartre"]);
  expect(read).toBeLessThan(100);
});

it("finds a town without reading the records that mention it only in a group's notes", async () => {
  let read = 0;
  const schools = collection("records", {
    name: text,
    details: {
      kind: "group",
      fields: {
        campus: { kind: "group", fields: { town: text } },
        staffNote: { kind: "text", private: true },
        notes: { kind: "richText" },
      },
    },
  });
  const site = await openSite(siteOf({ schools }), (real) =>
    watched(real, {
      after: ({ rowsRead }) => {
        read += rowsRead;
      },
    }),
  );
  const plain = "A trip to Montréal";
  const document = {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: plain }] }],
  };
  await site.write(
    Array.from({ length: 50 }, (_, i) =>
      creating("schools", {
        name: i === 3 ? "North" : "School " + i,
        details: {
          campus: { town: i === 3 ? "Montréal" : "Laval" },
          staffNote: "Québec",
          notes: { $text: { document, plain } },
        },
      }),
    ),
  );
  const find = async (search: string) =>
    (await site.during(listRecords({ ...listing, search }))).items.map(({ title }) => title);
  read = 0;
  expect(await find("montreal")).toEqual(["North"]);
  expect(await find("quebec")).toEqual([]);
  expect(read).toBeLessThan(30);
});
