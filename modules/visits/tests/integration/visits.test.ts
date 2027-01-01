import { siteFormat } from "@repo/definition";
import type { OperationsOf } from "@repo/module/contract";
import type { JobMessage } from "@repo/module/host";
import { openModules } from "@repo/testing/modules";
import { expect, it } from "vitest";

import type { Period, visits } from "../../src/contract.ts";
import type { Query } from "../../src/questions.ts";
import { liveVisits, simulatedVisits, visitsModule } from "../../src/runtime.ts";

async function open(
  time: string,
  timeZone = "Asia/Kolkata",
  layer: ReturnType<typeof liveVisits> = simulatedVisits,
  options: Pick<Parameters<typeof openModules>[0], "inObject" | "onFailedJob"> = {},
) {
  const clock = { now: Date.parse(time) };
  const site = await openModules({
    modules: [visitsModule],
    layer,
    clock,
    ...options,
    definition: {
      format: siteFormat,
      name: "A school",
      analytics: { events: { "lesson.started": { level: ["advanced"] } } },
      languages: ["en"],
      timeZone,
      collections: {},
      pages: {},
      secrets: [],
      handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
    },
  });
  const ask = site.asking<OperationsOf<typeof visits>>();
  return { clock, ask, site };
}

const arrival = { website: "news.example", country: "IN" };

it("counts a late visit once even when its next page opens after midnight at the business", async () => {
  const { clock, ask } = await open("2026-12-31T18:29:59Z");
  await ask("visits.count", { page: "/courses", arrival });
  clock.now += 1000;
  await ask("visits.count", { page: "/lessons", arrival: null });
  expect(await ask("visits.look", { period: "today" })).toMatchObject({
    first: "2027-01-01",
    now: { views: 1, visits: 0 },
    before: null,
    pages: [{ name: "/lessons", count: 1 }],
    websites: [],
    countries: [],
  });
  const week = await ask("visits.look", { period: "week" });
  expect(week).toMatchObject({
    first: "2026-12-25",
    last: "2026-12-31",
    now: { views: 1, visits: 1 },
    before: null,
    pages: [{ name: "/courses", count: 1 }],
    websites: [{ name: "news.example", count: 1 }],
    countries: [{ name: "IN", count: 1 }],
  });
  expect(week.points.at(-1)).toEqual({ day: "2026-12-31", views: 1, visits: 1, before: null });
});

it("counts live navigation without adding a staff preview to visits or referrals", async () => {
  const { ask } = await open("2026-10-04T02:00:00Z");
  await ask(
    "visits.count",
    { page: "/preview", arrival },
    {
      actor: "visitor",
      visitor: { session: null, guest: null, preview: "review", address: null },
    },
  );
  await ask("visits.count", { page: "/home", arrival: { country: "", website: "" } });
  await ask("visits.count", { page: "/courses", arrival: null });
  expect(await ask("visits.look", { period: "today" })).toMatchObject({
    now: { views: 2, visits: 1 },
    direct: 1,
    unknownCountry: 1,
    websites: [],
    countries: [],
    pages: [
      { name: "/courses", count: 1 },
      { name: "/home", count: 1 },
    ],
  });
});

it.each([
  ["Australia/Sydney", "2026-10-03T14:00:00Z", "2026-10-04T13:00:00Z", "2026-10-04"],
  ["America/New_York", "2026-11-01T04:00:00Z", "2026-11-02T05:00:00Z", "2026-11-01"],
])("assigns both ends of a daylight saving day in %s", async (zone, start, end, day) => {
  const { clock, ask } = await open(start, zone);
  await ask("visits.count", { page: "/morning", arrival });
  clock.now = Date.parse(end) - 1;
  await ask("visits.count", { page: "/evening", arrival: null });
  clock.now++;
  await ask("visits.count", { page: "/tomorrow", arrival });
  const week = await ask("visits.look", { period: "week" });
  expect(week).toMatchObject({ last: day, timeZone: zone, now: { views: 2, visits: 1 } });
  expect(week.points.at(-1)).toMatchObject({ day, views: 2, visits: 1 });
});

it("separates a quiet day from a gap and withholds an incomplete comparison", async () => {
  const { clock, ask, site } = await open("2026-10-01T04:00:00Z");
  for (let i = 0; i < 9; i++) {
    if (i !== 4) await site.runJob("visits.check", {});
    if (i < 8) clock.now += 86_400_000;
  }
  const week = await ask("visits.look", { period: "week" });
  expect(week).toMatchObject({ status: "partial", now: null, before: null });
  expect(week.points[0]).toMatchObject({ day: "2026-10-02", visits: 0, views: 0 });
  expect(week.points[3]).toMatchObject({ day: "2026-10-05", visits: null, views: null });
});

it.each(["service", "scope"])("disables live reports without the reporting %s", async (missing) => {
  const layer =
    missing === "service" ? liveVisits("school") : liveVisits(undefined, await quietWeeks());
  const { ask } = await open("2026-10-16T04:00:00Z", "UTC", layer);
  await ask("visits.count", { page: "/shop", arrival });
  expect(await ask("visits.look", { period: "today" })).toMatchObject({
    status: "disabled",
    now: null,
    before: null,
    latestAt: null,
    refreshedAt: null,
    direct: null,
    unknownCountry: null,
  });
});

it("keeps a page usable during a service failure without reporting zero", async () => {
  const failed = async (): Promise<never> => {
    throw new Error("Service unavailable");
  };
  const { ask } = await open(
    "2026-10-01T04:00:00Z",
    "UTC",
    liveVisits("school", { collect: failed, look: failed, explore: failed }),
  );
  await ask("visits.count", { page: "/shop", arrival });
  expect(await ask("visits.look", { period: "week" })).toMatchObject({
    status: "unavailable",
    now: null,
    before: null,
    latestAt: null,
    refreshedAt: null,
    direct: null,
    unknownCountry: null,
  });
});

it("refreshes late arrivals after the sink delay and never carries today's counts past midnight", async () => {
  const start = "2026-10-04T23:55:00Z";
  const source = await open(start, "UTC");
  const { clock, ask } = await open(
    start,
    "UTC",
    liveVisits("school", {
      collect: async () => {},
      explore: (query) => source.ask("visits.explore", { query }),
      look: (period) => source.ask("visits.look", { period }),
    }),
  );
  const report = () => ask("visits.look", { period: "today" });
  expect(await report()).toMatchObject({ now: null, direct: null, unknownCountry: null });
  await source.ask("visits.count", { page: "/sale", arrival });
  clock.now = source.clock.now = Date.parse("2026-10-04T23:56:00Z");
  expect((await report()).refreshedAt).toBe(Date.parse(start));
  clock.now = source.clock.now = Date.parse("2026-10-04T23:59:00Z");
  expect((await report()).now).toEqual({ views: 1, visits: 1 });
  clock.now = source.clock.now = Date.parse("2026-10-05T00:00:00Z");
  expect(await report()).toMatchObject({ first: "2026-10-05", now: null });
});

it.each([
  { delivery: "lost", accepted: false, counts: null },
  { delivery: "accepted without acknowledgment", accepted: true, counts: { views: 1, visits: 1 } },
])(
  "reports a partial week after restart when a view was $delivery",
  async ({ accepted, counts }) => {
    const start = "2026-10-01T04:00:00Z";
    const source = await open(start, "UTC");
    const layer = liveVisits("school", {
      collect: async (view) => {
        if (!view) {
          await source.site.runJob("visits.check", {});
          return;
        }
        if (accepted && "arrival" in view) await source.ask("visits.count", view);
        throw new Error("Delivery not confirmed");
      },
      explore: (query) => source.ask("visits.explore", { query }),
      look: (period) => source.ask("visits.look", { period }),
    });
    const { clock, ask, site } = await open(start, "UTC", layer);
    for (let day = 1; day <= 16; day++) {
      clock.now = source.clock.now = Date.UTC(2026, 9, day, 4);
      await site.runJob("visits.check", {});
      if (day === 5) await source.ask("visits.count", { page: "/old", arrival });
      if (day === 12) await ask("visits.count", { page: "/offer", arrival });
    }
    await site.settle();
    expect(await source.ask("visits.look", { period: "week" })).toMatchObject({
      status: "ready",
      before: { views: 1, visits: 1 },
    });
    await site[Symbol.asyncDispose]();
    const restarted = await open("2026-10-16T04:00:00Z", "UTC", layer, { inObject: site.inObject });
    const week = await restarted.ask("visits.look", { period: "week" });
    expect(week).toMatchObject({
      status: "partial",
      now: counts,
      direct: accepted ? 0 : null,
      unknownCountry: accepted ? 0 : null,
      before: null,
      pages: accepted ? [{ name: "/offer", count: 1 }] : [],
    });
    expect(week.points.every((point) => point.before === null)).toBe(true);
    expect(week.points[3]).toEqual({
      day: "2026-10-12",
      views: accepted ? 1 : null,
      visits: accepted ? 1 : null,
      before: null,
    });
  },
);

it("recovers a quiet week when the nightly collection check succeeds on retry", async () => {
  const start = "2026-10-01T03:00:00Z";
  const source = await open(start, "UTC");
  const retry: JobMessage[] = [];
  let offline = false;
  const { site, clock, ask } = await open(
    start,
    "UTC",
    liveVisits("school", {
      collect: async () => {
        if (offline) throw new Error("Pipeline offline");
        await source.site.runJob("visits.check", {});
      },
      explore: (query) => source.ask("visits.explore", { query }),
      look: (period) => source.ask("visits.look", { period }),
    }),
    { onFailedJob: (message) => retry.push(message) },
  );
  await site.tick();
  for (let day = 1; day <= 9; day++) {
    clock.now = source.clock.now = Date.UTC(2026, 9, day, 3, 20);
    offline = day === 5;
    await site.tick();
    offline = false;
    for (const message of retry.splice(0)) await site.deliver(message, 2);
  }
  expect(await ask("visits.look", { period: "week" })).toMatchObject({
    first: "2026-10-02",
    last: "2026-10-08",
    status: "ready",
    now: { views: 0, visits: 0 },
  });
});

async function quietWeeks() {
  const source = await open("2026-10-01T04:00:00Z", "UTC");
  for (let day = 1; day <= 16; day++) {
    source.clock.now = Date.UTC(2026, 9, day, 4);
    await source.site.runJob("visits.check", {});
  }
  return {
    collect: async () => {
      throw new Error("Delivery not confirmed");
    },
    explore: (query: Query) => source.ask("visits.explore", { query }),
    look: (period: Period) => source.ask("visits.look", { period }),
  };
}

it("keeps a lost view on its original calendar day and isolates a replacement scope", async () => {
  const source = await quietWeeks();
  const live = liveVisits("school", source);
  const { site, ask } = await open("2026-10-11T15:00:00Z", "Australia/Sydney", live);
  await ask("visits.count", { page: "/offer", arrival });
  await site[Symbol.asyncDispose]();
  const options = { inObject: site.inObject };
  const end = "2026-10-16T04:00:00Z";
  const moved = await open(end, "UTC", live, options);
  const week = await moved.ask("visits.look", { period: "week" });
  expect(week).toMatchObject({ status: "partial", mixedTimeZones: true, before: null });
  expect(week.points[2]).toMatchObject({ day: "2026-10-11", views: 0 });
  expect(week.points[3]).toMatchObject({ day: "2026-10-12", views: null });
  await moved.site[Symbol.asyncDispose]();
  const other = await open(end, "UTC", liveVisits("college", source), options);
  expect(await other.ask("visits.look", { period: "week" })).toMatchObject({
    status: "ready",
    mixedTimeZones: false,
    now: { visits: 0, views: 0 },
    before: { visits: 0, views: 0 },
  });
});

it("withholds the comparison if the first day of the previous week has a gap", async () => {
  const live = liveVisits("school", await quietWeeks());
  const { clock, ask } = await open("2026-10-02T12:00:00Z", "UTC", live);
  await ask("visits.count", { page: "/offer", arrival });
  clock.now = Date.parse("2026-10-16T04:00:00Z");
  const week = await ask("visits.look", { period: "week" });
  expect(week).toMatchObject({
    status: "ready",
    now: { visits: 0, views: 0 },
    direct: 0,
    unknownCountry: 0,
    before: null,
  });
  expect(week.points.every((point) => point.before === null)).toBe(true);
});

it("marks the days lost in a rewind even when the reader has a check for each day", async () => {
  const live = liveVisits("school", await quietWeeks());
  const { site, clock, ask } = await open("2026-10-11T18:00:00Z", "UTC", live);
  const rewind = await site.backUp([]);
  clock.now = Date.parse("2026-10-12T12:00:00Z");
  await ask("visits.count", { page: "/offer", arrival });
  clock.now = Date.parse("2026-10-16T04:00:00Z");
  const before = await ask("visits.look", { period: "week" });
  expect(before.points.map((point) => point.views)).toEqual([0, 0, 0, null, 0, 0, 0]);
  await rewind();
  const week = await ask("visits.look", { period: "week" });
  expect(week).toMatchObject({ status: "partial", now: null, before: null });
  expect(week.points.map((point) => point.views)).toEqual([0, 0, null, null, null, null, null]);
});

it("keeps a cached report's age when a refresh fails", async () => {
  const start = "2026-10-12T04:00:00Z";
  const source = await open(start, "UTC");
  await source.ask("visits.count", { page: "/shop", arrival });
  let offline = false;
  const { ask, clock } = await open(
    start,
    "UTC",
    liveVisits("school", {
      collect: async () => {},
      explore: (query) => source.ask("visits.explore", { query }),
      look: (period) => {
        if (offline) throw new Error("No reader");
        return source.ask("visits.look", { period });
      },
    }),
  );
  const report = () => ask("visits.look", { period: "today" });
  clock.now = source.clock.now = Date.parse("2026-10-12T04:01:00Z");
  expect((await report()).now).toEqual({ views: 1, visits: 1 });
  offline = true;
  clock.now = Date.parse("2026-10-12T04:05:00Z");
  expect(await report()).toMatchObject({
    stale: true,
    latestAt: Date.parse(start),
    refreshedAt: Date.parse("2026-10-12T04:01:00Z"),
    now: { views: 1, visits: 1 },
  });
  clock.now = Date.parse("2026-10-13T00:00:00Z");
  expect(await report()).toMatchObject({ status: "unavailable", now: null, refreshedAt: null });
});

it("keeps a missed custom event across restarts without marking a quiet traffic week incomplete", async () => {
  const source = await quietWeeks();
  const live = liveVisits("school", source);
  const { ask, site } = await open("2026-10-12T12:00:00Z", "UTC", live);
  await ask("visits.track", { name: "lesson.started", properties: { level: "advanced" } });
  await site.settle();
  await site[Symbol.asyncDispose]();
  const restarted = await open("2026-10-16T04:00:00Z", "UTC", live, { inObject: site.inObject });
  const query = {
    first: "2026-10-09",
    last: "2026-10-15",
    cards: [{ kind: "counts", match: { event: "custom.lesson.started" }, by: "property.level" }],
  } as const;
  expect(await restarted.ask("visits.explore", { query })).toMatchObject({ status: "partial" });
  expect(await restarted.ask("visits.look", { period: "week" })).toMatchObject({
    status: "ready",
    now: { views: 0, visits: 0 },
  });
  expect(
    await restarted.ask("visits.explore", { query: { ...query, first: "2026-10-13" } }),
  ).toMatchObject({ status: "ready" });
});

it("keeps a traffic gap when custom events fail before and after the view", async () => {
  const { ask, site, clock } = await open(
    "2026-10-12T12:00:00Z",
    "UTC",
    liveVisits("school", await quietWeeks()),
  );
  const lesson = { name: "lesson.started", properties: { level: "advanced" } };
  await ask("visits.track", lesson);
  await site.settle();
  await ask("visits.count", { page: "/lesson", arrival });
  await ask("visits.track", lesson);
  await site.settle();
  clock.now = Date.UTC(2026, 9, 16, 4);
  expect(await ask("visits.look", { period: "week" })).toMatchObject({
    status: "partial",
    now: null,
  });
});
