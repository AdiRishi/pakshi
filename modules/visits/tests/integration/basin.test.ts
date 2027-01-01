import { DatabaseSync } from "node:sqlite";

import { epochMillis } from "@repo/definition/time";
import { expect, it, type TestContext } from "vitest";

import { type Basin, basin } from "../../src/basin.ts";
import stream from "../../stream.json" with { type: "json" };

type Row = Parameters<Basin["VISITS_STREAM"]["send"]>[0][number];
const arrival = { website: "news.example", country: "AU" };
const zone = "Australia/Sydney";

function warehouse({ onTestFinished }: TestContext) {
  const db = new DatabaseSync(":memory:");
  onTestFinished(() => db.close());
  const fields = stream.schema.fields;
  const columns = fields.map(
    ({ name, type, required }) =>
      `${name} ${type === "string" ? "TEXT" : "INTEGER"}${required ? " NOT NULL" : ""}`,
  );
  db.exec(`ATTACH ':memory:' AS "default";
    CREATE TABLE "default".visits (${columns.join(", ")}) STRICT`);
  const insert = db.prepare(`INSERT INTO "default".visits VALUES
    (${fields.map(({ name }) => "$" + name).join(", ")})`);
  const pending: Row[] = [];
  const publish = (size = pending.length) => {
    for (const event of pending.splice(0, size)) insert.run(event);
  };
  const clock = { now: Date.parse("2026-10-04T00:00:00Z") };
  const service = (site: string, afterRead?: () => void) =>
    basin(
      {
        BASIN_ACCOUNT: "example",
        BASIN_BUCKET: "traffic",
        BASIN_READ_TOKEN: "simulation",
        VISITS_STREAM: {
          send: async (events) => {
            pending.push(...events);
          },
        },
      },
      { site },
      () => clock.now,
      async (url, init) => {
        const request = new Request(url, init);
        expect(request.url).toBe(
          "https://api.sql.cloudflarestorage.com/api/v1/accounts/example/basin-sql/query/traffic",
        );
        expect(request.headers.get("authorization")).toBe("Bearer simulation");
        expect(request.redirect).toBe("manual");
        const { query }: { query: string } = await request.json();
        const rows = db.prepare(query).all();
        afterRead?.();
        return Response.json({
          success: true,
          errors: [],
          result: { rows },
        });
      },
    );
  return {
    clock,
    service,
    purchases: () =>
      db
        .prepare(`SELECT DISTINCT site, event_id, order_id, currency, amount_minor
      FROM "default".visits WHERE event_kind = 'order.paid'`)
        .all(),
    publish,
    // A large historical partition at the ingestion boundary.
    populate: (sql: string) => {
      db.exec(sql);
    },
  };
}

it("keeps delayed views and their rankings with the site that received them", async (context) => {
  const { publish, service, clock } = warehouse(context);
  const tea = service("tea");
  const music = service("music");
  await tea.collect({ page: "/shared", arrival }, zone);
  await tea.collect({ page: "/story", arrival: null }, zone);
  await music.collect(
    { page: "/shared", arrival: { country: "US", website: "" } },
    "America/New_York",
  );
  clock.now = Date.parse("2026-10-04T06:00:00Z");
  await music.collect({ page: "/shared", arrival: null }, "America/New_York");
  expect(await tea.look("today", zone)).toMatchObject({
    status: "partial",
    now: null,
    latestAt: null,
  });
  publish();
  expect(await tea.look("today", zone)).toMatchObject({
    now: { views: 2, visits: 1 },
    websites: [{ name: "news.example", count: 1 }],
    countries: [{ name: "AU", count: 1 }],
    pages: [
      { name: "/shared", count: 1 },
      { name: "/story", count: 1 },
    ],
  });
  expect(await music.look("today", "America/New_York")).toMatchObject({
    first: "2026-10-04",
    now: { views: 1, visits: 0 },
    pages: [{ name: "/shared", count: 1 }],
  });
  expect(await music.look("week", "America/New_York")).toMatchObject({
    last: "2026-10-03",
    now: { views: 1, visits: 1 },
    direct: 1,
    websites: [],
    countries: [{ name: "US", count: 1 }],
  });
});

it("ranks a late sale after a thousand routes and reconciles Other without hiding unknown countries", async (context) => {
  const { service, publish, populate } = warehouse(context);
  populate(`WITH RECURSIVE pages(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM pages WHERE i < 1001)
    INSERT INTO "default".visits (site, local_day, time_zone, observed_ms, route, page_view, arrival,referrer, referred, country, located) SELECT 'tea', '2026-10-04', 'Australia/Sydney', 1791072000000,
      '/p/' || i, 1, 1, i || '.example', 1, 'AU', 1 FROM pages`);
  const tea = service("tea");
  for (let i = 0; i < 4; i++)
    await tea.collect({ page: "/sale", arrival: { website: "late.example", country: "" } }, zone);
  publish();
  const report = await tea.look("today", zone);
  expect(report.now).toEqual({ views: 1005, visits: 1005 });
  expect(report.pages[0]).toEqual({ name: "/sale", count: 4 });
  expect(report.websites[0]).toEqual({ name: "late.example", count: 4 });
  expect(report.pages.at(-1)).toEqual({ name: "", count: 992 });
  expect(report.websites.at(-1)).toEqual({ name: "", count: 992 });
  expect(report.countries).toEqual([{ name: "AU", count: 1001 }]);
  expect(report.unknownCountry).toBe(4);
});

it("compares two full years across leap day and refreshes a late arrival in the first month", async (context) => {
  const { clock, service, populate, publish } = warehouse(context);
  populate(`WITH RECURSIVE days(d) AS (
    VALUES('2024-02-29') UNION ALL SELECT date(d, '+1 day') FROM days WHERE d < '2026-03-01'
    ) INSERT INTO "default".visits (site, local_day, time_zone, observed_ms, route, page_view, arrival,referrer, referred, country, located) SELECT 'tea', d, 'UTC', unixepoch(d)*1000,
    '', 0, 0, '', 0, '', 0 FROM days`);
  const tea = service("tea");
  clock.now = Date.parse("2024-02-29T23:59:59Z");
  await tea.collect({ page: "/expired", arrival }, "UTC");
  publish();
  clock.now += 1000;
  await tea.collect({ page: "/spring", arrival }, "UTC");
  clock.now = Date.parse("2026-03-31T10:00:00Z");
  expect(await tea.look("year", "UTC")).toMatchObject({
    status: "ready",
    first: "2025-03-01",
    last: "2026-02-28",
    now: { views: 0, visits: 0 },
    before: { views: 0, visits: 0 },
  });
  publish();
  const year = await tea.look("year", "UTC");
  expect(year.before).toEqual({ views: 1, visits: 1 });
  expect(year.points[0]).toEqual({ day: "2025-03-01", views: 0, visits: 0, before: 1 });
});

it.each([
  { reason: "truncated", error: /truncated/u, result: { truncated: true, rows: [] } },
  {
    reason: "another site's",
    error: /Invalid daily traffic totals/u,
    result: {
      rows: [
        {
          site: "music",
          local_day: "2026-10-04",
          first_zone: zone,
          last_zone: zone,
          latest: 1791072000000,
          invalid: 0,
          views: 0,
          visits: 0,
          referred: 0,
          located: 0,
        },
      ],
    },
  },
])("rejects $reason Basin results", async ({ result, error }) => {
  const service = basin(
    {
      BASIN_ACCOUNT: "example",
      BASIN_BUCKET: "traffic",
      BASIN_READ_TOKEN: "simulation",
      VISITS_STREAM: { send: async () => {} },
    },
    { site: "tea" },
    () => epochMillis("2026-10-04T00:00:00Z"),
    async () => Response.json({ success: true, result }),
  );
  await expect(service.look("today", zone)).rejects.toThrow(error);
});

it("keeps the original calendar day after a time zone change and flags the history", async (context) => {
  const { clock, service, publish } = warehouse(context);
  const tea = service("tea");
  clock.now = Date.parse("2026-10-04T13:15:00Z");
  await tea.collect({ page: "/late", arrival }, zone);
  clock.now = Date.parse("2026-10-05T08:00:00Z");
  await tea.collect(null, "UTC");
  publish();
  expect(await tea.look("today", "UTC")).toMatchObject({
    first: "2026-10-05",
    mixedTimeZones: true,
    now: { visits: 1, views: 1 },
    before: null,
    pages: [{ name: "/late", count: 1 }],
  });
});

it("refreshes totals and rankings together when a batch lands during a read", async (context) => {
  const { service, publish } = warehouse(context);
  const tea = service("tea", publish);
  await tea.collect({ page: "/shop", arrival }, zone);
  publish();
  await tea.collect({ page: "/shop", arrival }, zone);
  expect(await tea.look("today", zone)).toMatchObject({
    now: { views: 2, visits: 2 },
    countries: [{ name: "AU", count: 2 }],
    pages: [{ name: "/shop", count: 2 }],
    websites: [{ name: "news.example", count: 2 }],
  });
});

it("stops after a second inconsistent read and recovers on the next request", async (context) => {
  const { service, publish } = warehouse(context);
  const tea = service("tea", () => publish(1));
  for (let i = 0; i < 4; i++) await tea.collect({ page: "/shop", arrival: null }, zone);
  publish(1);
  await expect(tea.look("today", zone)).rejects.toBeInstanceOf(Error);
  expect(await tea.look("today", zone)).toMatchObject({
    now: { views: 4, visits: 0 },
    pages: [{ name: "/shop", count: 4 }],
  });
});

it("counts a replay once per site while keeping earlier rows without IDs", async (context) => {
  const { service, publish, populate } = warehouse(context);
  const first = service("first");
  const second = service("second");
  await first.collect({ page: "/same", arrival }, zone);
  publish();
  populate(`INSERT INTO "default".visits SELECT * FROM "default".visits;
  UPDATE "default".visits SET site = 'second' WHERE rowid = 2;
  INSERT INTO "default".visits SELECT * FROM "default".visits;
  INSERT INTO "default".visits
    (site, local_day, time_zone, observed_ms, route, page_view, arrival, referrer, referred, country, located)
    VALUES ('first', '2026-10-04', 'Australia/Sydney', 1791072000000, '/same', 1, 0, '', 0, '', 0)`);
  expect((await first.look("today", zone)).pages).toEqual([{ name: "/same", count: 2 }]);
  expect((await second.look("today", zone)).now).toEqual({ views: 1, visits: 1 });
});

it("refuses conflicting deliveries of the same observation", async (context) => {
  const { service, publish, populate } = warehouse(context);
  const shop = service("shop");
  await shop.collect({ page: "/catalog", arrival }, zone);
  publish();
  populate(`INSERT INTO "default".visits SELECT * FROM "default".visits;
 UPDATE "default".visits SET route = '/different' WHERE rowid = 2`);
  await expect(shop.look("today", zone)).rejects.toBeInstanceOf(Error);
});

it("keeps interactions and replayed purchases separate from page rankings and arrivals", async (context) => {
  const { publish, service, purchases } = warehouse(context);
  const club = service("club");
  await club.collect({ page: "/classes", arrival }, zone);
  await club.collect({ kind: "link.click", page: "/classes", target: "enquire" }, zone);
  const paid = { kind: "order.paid", order: "order-1", amount: 7900, currency: "AUD" } as const;
  await club.collect(paid, zone);
  await club.collect(paid, zone);
  publish();
  expect(purchases()).toEqual([
    {
      site: "club",
      event_id: "order.paid:order-1",
      order_id: "order-1",
      currency: "AUD",
      amount_minor: 7900,
    },
  ]);
  expect(await club.look("today", zone)).toMatchObject({
    now: { views: 1, visits: 1 },
    pages: [{ name: "/classes", count: 1 }],
  });
});

it("connects a Monday referral to Friday's verified purchase without merging anonymous or other sites' activity", async (context) => {
  const { service, publish, clock } = warehouse(context);
  const school = service("school");
  const first = "2026-09-28";
  const last = "2026-10-02";
  const browser = { anonymous: "private-browser" };
  const buyer = { ...browser, account: "private-account" };
  const page = { page: "/course", arrival, campaign: "spring" };
  clock.now = epochMillis("2026-09-28T00:00:00Z");
  await school.collect({ ...page, ...browser }, zone);
  await school.collect(page, zone);
  await school.collect({ ...page, anonymous: "withdrawn" }, zone);
  await school.collect({ ...page, anonymous: "shared-before-signout" }, zone);
  await service("other").collect({ ...page, ...browser, campaign: "private-other" }, zone);
  clock.now = epochMillis("2026-10-02T00:00:00Z");
  await school.collect({ kind: "account.signed_in", ...buyer, id: "private-sign-in" }, zone);
  clock.now++;
  await school.collect(
    { kind: "custom", name: "lesson.started", properties: { level: "basic" }, ...buyer },
    zone,
  );
  clock.now++;
  const paid = {
    kind: "order.paid",
    order: "private-sale",
    amount: 2400,
    currency: "AUD",
  } as const;
  await school.collect({ ...paid, ...buyer, anonymous: "private-second-device" }, zone);
  await school.collect({ ...paid, ...buyer, anonymous: "private-second-device" }, zone);
  await school.collect(
    { ...paid, order: "private-other-sale", currency: "GBP", amount: 800, ...buyer },
    zone,
  );
  await school.collect({ ...paid, order: "after-withdrawal" }, zone);
  await school.collect(
    { ...paid, order: "next", anonymous: "shared-after-signout", account: "next-account" },
    zone,
  );
  await service("other").collect({ ...paid, ...buyer, order: "other" }, zone);
  publish();
  clock.now = epochMillis("2026-10-03T00:00:00Z");
  const start = { event: "page.view", filter: { by: "campaign", value: "spring" } } as const;
  const sale = { event: "order.paid" } as const;
  const result = await school.explore(
    {
      first,
      last,
      cards: [
        { kind: "counts", by: "property.level", match: { event: "custom.lesson.started" } },
        {
          kind: "funnel",
          steps: [start, { event: "account.signed_in" }, { event: "custom.lesson.started" }, sale],
        },
        { kind: "journeys", start },
        { kind: "attribution", match: sale, by: "campaign" },
        { kind: "retention", start, returning: sale, days: 4 },
        { kind: "counts", by: "event", match: {} },
      ],
    },
    zone,
    true,
  );
  expect(result.status).toBe("partial");
  expect(result.series?.[0]?.rows).toMatchObject([{ label: "basic", count: 1 }]);
  expect(result.series?.[1]?.rows.map((row) => row.count)).toEqual([3, 1, 1, 1]);
  expect(result.series?.[2]?.rows).toMatchObject([
    { count: 2 },
    { count: 1, label: expect.stringMatching(/course.*signed_in.*lesson.started.*order.paid/u) },
  ]);
  expect(result.series?.[3]?.rows).toContainEqual({
    label: "spring",
    count: 2,
    paid: [{ $money: [2400, "AUD"] }, { $money: [800, "GBP"] }],
  });
  expect(result.series?.[3]?.rows).toContainEqual(
    expect.objectContaining({ label: null, count: 2 }),
  );
  expect(result.series?.[4]?.rows).toMatchObject([{ label: first, count: 1, eligible: 3 }]);
  expect(result.series?.[5]?.rows).toContainEqual(
    expect.objectContaining({ label: "order.paid", count: 4 }),
  );
  expect(JSON.stringify(result)).not.toMatch(/private-|withdrawn|shared-|next-account/u);
});

it("filters a historical choice and counts a return on the next calendar day across a 23 hour day", async (context) => {
  const { clock, service, publish } = warehouse(context);
  const club = service("club");
  const first = "2026-10-04";
  const last = "2026-10-05";
  const anonymous = "member";
  clock.now = epochMillis("2026-10-03T14:02:00Z");
  await club.collect(
    { kind: "custom", name: "lesson.started", properties: { level: "old" }, anonymous },
    zone,
  );
  await club.collect(
    { kind: "custom", name: "lesson.started", properties: { level: "new" } },
    zone,
  );
  await club.collect({ kind: "link.click", target: "join", page: "/lessons", anonymous }, zone);
  clock.now = epochMillis("2026-10-04T13:01:00Z");
  await club.collect({ page: "/lessons", anonymous, arrival }, zone);
  publish();
  const start = {
    event: "custom.lesson.started",
    filter: { by: "property.level", value: "old" },
  } as const;
  const query = {
    first,
    last,
    cards: [
      { kind: "counts", match: start, by: "day" },
      { kind: "retention", start, returning: { event: "page.view" }, days: 1 },
      { kind: "funnel", steps: [start, { event: "link.click" }] },
    ],
  } as const;
  expect((await club.explore(query, zone, true)).series?.[1]?.rows).toEqual([]);
  clock.now = epochMillis("2026-10-05T14:00:00Z");
  const report = await club.explore(query, zone, true);
  expect(report).toMatchObject({
    events: ["custom.lesson.started", "link.click", "page.view"],
    properties: ["level"],
    series: [
      { rows: [{ label: first, count: 1 }] },
      { rows: [{ label: first, count: 1, eligible: 1 }] },
      { rows: [{ count: 1 }, { count: 0 }] },
    ],
  });
  expect(await club.explore(query, zone, false)).toMatchObject({
    linked: false,
    series: [{ rows: [{ count: 1 }] }, { rows: [] }, { rows: [{ count: 0 }, { count: 0 }] }],
  });
});

it("counts a busy day of legacy views without sampling or fetching every page unless requested", async (context) => {
  const { service, populate } = warehouse(context);
  populate(`WITH RECURSIVE pages(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM pages WHERE i < 10001)
    INSERT INTO "default".visits (site, local_day, time_zone, observed_ms, route, page_view, arrival, referrer, referred, country, located)
    SELECT 'tea', '2026-10-04', 'Australia/Sydney', 1791072000000, '/p/' || i, 1, 1, '', 0, '', 0 FROM pages`);
  const tea = service("tea");
  const date = { first: "2026-10-04", last: "2026-10-04" };
  expect(
    await tea.explore(
      { ...date, cards: [{ kind: "counts", by: "event", match: {} }] },
      zone,
      false,
    ),
  ).toMatchObject({
    series: [{ rows: [{ label: "page.view", count: 10001 }] }],
  });
  expect(
    await tea.explore({ ...date, cards: [{ kind: "counts", by: "page", match: {} }] }, zone, false),
  ).toEqual({ status: "too_large", series: null });
});
