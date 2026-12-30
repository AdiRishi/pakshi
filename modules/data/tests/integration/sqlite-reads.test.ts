import type { SiteStorage } from "@repo/module/runtime";
import { watched } from "@repo/testing/watched-storage";
import { expect, it } from "vitest";

import { collection, creating, openSite, siteOf, text } from "../site.ts";

function countReads() {
  const reads = {
    rows: 0,
    observe: (storage: SiteStorage) =>
      watched(storage, {
        after: ({ rowsRead }) => {
          reads.rows += rowsRead;
        },
      }),
  };
  return reads;
}

const listing = {
  collection: "schools",
  show: "all",
  where: {},
  orderBy: [],
  limit: 10,
  cursor: null,
  total: false,
} as const;

it("checks only the edited booking and keeps its retired venue when an older site corrects a name", async () => {
  const reads = countReads();
  const first = siteOf({ bookings: collection("records", { name: text }) });
  const site = await openSite(first, reads.observe);
  const bookings = (options: string[]) =>
    siteOf({
      bookings: collection("records", {
        name: text,
        venue: { kind: "select", options },
        guests: { kind: "list", optional: true, fields: { venue: { kind: "select", options } } },
      }),
    });
  await site.release(bookings(["Hall", "Garden"]));
  const guests = [{ id: "one", venue: "Hall" }];
  const { id } = await site.create("bookings", { name: "Asa", venue: "Hall", guests });
  await site.rows(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)
    INSERT INTO records_bookings (id, version, created_at, updated_at, "name:text", "venue:text")
    SELECT 'old' || i, 'v', i, i, 'Other', 'Garden' FROM n`);
  await site.release(bookings(["Garden"]));
  await site.rows(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200)
    INSERT INTO pakshi_releases (definition, prepared_at, live_at)
    SELECT definition, prepared_at - i, live_at - i FROM pakshi_releases, n WHERE number = 1`);

  reads.rows = 0;
  await site.write(
    [{ change: "update", collection: "bookings", id, values: { name: "Asha" }, if: null }],
    { release: 1 },
  );
  expect(reads.rows).toBeGreaterThan(0);
  expect(reads.rows).toBeLessThan(100);
  expect(await site.get("bookings", id)).toMatchObject({ name: "Asha", venue: "Hall", guests });
});

it("reads only a few rows to find a rare name or the cheapest prices", async () => {
  const reads = countReads();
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
    reads.observe,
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
  reads.rows = 0;
  const search = "montmartre";
  const studio = await site.staff("records.list", { ...listing, search });
  const found = await site.list("schools", { where: { name: { contains: search } } });
  const cheapest = await site.list("schools", {
    currency: "INR",
    orderBy: [["price", "asc"]],
    limit: 1,
  });
  for (const row of [studio.items[0]?.title, found.items[0]?.name, cheapest.items[0]?.name])
    expect(row).toBe("École de Montmartre");
  expect(reads.rows).toBeGreaterThan(0);
  expect(reads.rows).toBeLessThan(100);
});

it("looks up a rare title before sorting drafts or published pages by date", async () => {
  const reads = countReads();
  const site = await openSite(
    siteOf({ schools: collection("content", { name: text }) }),
    reads.observe,
  );

  const run = crypto.randomUUID();
  for (let offset = 0; offset < 120; offset += 40) {
    const entries = Array.from({ length: 40 }, (_, i) => {
      const index = offset + i;
      const name = index === 1 ? "École de Montmartre" : `London ${index}`;
      return {
        source: name,
        entry: {
          id: `course-${index}`,
          languages: [
            {
              language: "en",
              values: { name },
              seo: { title: null, description: null },
              oldPaths: [],
            },
          ],
        },
      };
    });
    expect(await site.importing("import.save", { collection: "schools", run, entries })).toEqual(
      Array(40).fill(null),
    );
    expect(
      await site.importing("import.publish", {
        collection: "schools",
        run,
        entries: entries.map(({ entry }) => ({
          id: entry.id,
          languages: ["en"],
          publishedAt: null,
        })),
      }),
    ).toEqual(Array(40).fill(null));
  }
  reads.rows = 0;
  const search = "montmartre";
  const studio = await site.staff("content.list", { ...listing, language: "en", search });
  const online = await site.list("schools", { where: { name: { contains: search } } });
  expect(studio.items.map(({ title }) => title)).toEqual(["École de Montmartre"]);
  expect(online.items.map(({ name }) => name)).toEqual(["École de Montmartre"]);
  expect(reads.rows).toBeGreaterThan(0);
  expect(reads.rows).toBeLessThan(100);
});

it("finds a town without reading the records that mention it only in a group's notes", async () => {
  const reads = countReads();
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
  const site = await openSite(siteOf({ schools }), reads.observe);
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
    (await site.staff("records.list", { ...listing, search })).items.map(({ title }) => title);
  reads.rows = 0;
  expect(await find("montreal")).toEqual(["North"]);
  expect(await find("quebec")).toEqual([]);
  expect(reads.rows).toBeGreaterThan(0);
  expect(reads.rows).toBeLessThan(30);
});

it("reads what is near in time, and not the whole past of a hall", async () => {
  const lessons = collection(
    "records",
    { from: { kind: "date" }, until: { kind: "date" }, note: { kind: "text", optional: true } },
    { capacity: [{ max: 1, during: ["from", "until"] }] },
  );
  const reads = countReads();
  const site = await openSite(siteOf({ lessons }), reads.observe);
  await site.rows(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)
    INSERT INTO records_lessons (id, version, created_at, updated_at, "from:date", "until:date")
    SELECT 'old' || i, 'v', i, i, date('2015-01-01', '+' || i || ' days'),
      date('2015-01-02', '+' || i || ' days') FROM n`);
  reads.rows = 0;
  await site.create("lessons", { from: "2027-01-02", until: "2027-01-03" });
  expect(await site.left("lessons", { from: "2027-01-02", until: "2027-01-06" })).toBe(0);
  await site.update("lessons", "old2000", { note: "Paid late" });
  expect(reads.rows).toBeGreaterThan(0);
  // Cloudflare bills every row that the database looks at, and long work holds everybody.
  expect(reads.rows).toBeLessThan(200);
});

it("checks live ticket codes and venue references without reading unrelated tickets", async () => {
  const reads = countReads();
  const venues = collection("records", { name: text });
  const site = await openSite(
    siteOf({ venues, tickets: collection("records", { code: text }) }),
    reads.observe,
  );
  const hall = await site.create("venues", { name: "Hall" });
  await site.release(
    siteOf({
      venues,
      tickets: collection(
        "records",
        {
          code: text,
          venueId: { kind: "reference", to: "venues", optional: true },
        },
        { unique: [["code"]] },
      ),
    }),
  );
  await site.rows(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)
    INSERT INTO records_tickets (id, version, created_at, updated_at, "code:text")
    SELECT 'id' || i, 'v', i, i, 'old' || i FROM n`);
  const older = { release: 1 };
  reads.rows = 0;
  await site.create("tickets", { code: "G7" }, older);
  await site.write([{ change: "delete", collection: "venues", id: hall.id, if: null }], older);
  expect(reads.rows).toBeGreaterThan(0);
  expect(reads.rows).toBeLessThan(500);
  expect(await site.get("venues", hall.id)).toBeNull();
  expect(await site.get("tickets", { code: "G7" })).toMatchObject({ code: "G7" });
});

it("lets an older release delete only unused venues after a large event list gains references", async () => {
  const venues = collection("records", { name: text });
  const site = await openSite(siteOf({ venues }));
  const hall = await site.create("venues", { name: "Hall" });
  await site.release(
    siteOf({
      venues,
      events: collection("records", {
        venueIds: { kind: "reference", many: true, to: "venues", optional: true },
      }),
    }),
  );
  await site.rows(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)
    INSERT INTO records_events (id, version, created_at, updated_at)
    SELECT 'id' || i, 'v', i, i FROM n`);
  const unused = await site.create("venues", { name: "Garden" });
  await site.create("events", { venueIds: [hall.id] });
  const remove = (id: string) =>
    site.write([{ change: "delete", collection: "venues", id, if: null }], { release: 1 });
  await remove(unused.id);
  expect(await site.get("venues", unused.id)).toBeNull();
  await expect(remove(hall.id)).rejects.toMatchObject({ code: "in_use", fields: ["venueIds"] });
  expect(await site.get("venues", hall.id)).toEqual(hall);
});
