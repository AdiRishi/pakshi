import { siteFormat } from "@repo/definition";
import type { OperationsOf } from "@repo/module/contract";
import type { JobMessage } from "@repo/module/host";
import { openModules } from "@repo/testing/modules";
import { expect, it } from "vitest";

import type { visits } from "../../src/contract.ts";
import { liveVisits, simulatedVisits, visitsModule } from "../../src/runtime.ts";

async function open(
  time: string,
  timeZone = "Asia/Kolkata",
  layer = simulatedVisits,
  onFailedJob?: (message: JobMessage) => void,
) {
  const clock = { now: Date.parse(time) };
  const site = await openModules({
    modules: [visitsModule],
    layer,
    clock,
    ...(onFailedJob && { onFailedJob }),
    definition: {
      format: siteFormat,
      name: "A school",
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

it("never substitutes simulated counts when production collection is disabled", async () => {
  const { ask } = await open("2026-10-01T04:00:00Z", "UTC", liveVisits());
  await ask("visits.count", { page: "/shop", arrival });
  expect(await ask("visits.look", { period: "today" })).toMatchObject({
    status: "disabled",
    now: null,
    before: null,
    latestAt: null,
  });
});

it("keeps a page usable during a service failure without reporting zero", async () => {
  const failed = async (): Promise<never> => {
    throw new Error("Service unavailable");
  };
  const { ask } = await open(
    "2026-10-01T04:00:00Z",
    "UTC",
    liveVisits({ collect: failed, look: failed }),
  );
  await ask("visits.count", { page: "/shop", arrival });
  expect(await ask("visits.look", { period: "week" })).toMatchObject({
    status: "unavailable",
    now: null,
    before: null,
    latestAt: null,
  });
});

it("refreshes late arrivals after the sink delay and never carries today's counts past midnight", async () => {
  const start = "2026-10-04T23:55:00Z";
  const source = await open(start, "UTC");
  const { clock, ask } = await open(
    start,
    "UTC",
    liveVisits({
      collect: async () => {},
      look: (period) => source.ask("visits.look", { period }),
    }),
  );
  const report = () => ask("visits.look", { period: "today" });
  expect((await report()).now).toBeNull();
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
  "reports a partial week with known counts when a view was $delivery",
  async ({ accepted, counts }) => {
    const start = "2026-10-01T04:00:00Z";
    const source = await open(start, "UTC");
    const { clock, ask, site } = await open(
      start,
      "UTC",
      liveVisits({
        collect: async (view) => {
          if (!view) {
            await source.site.runJob("visits.check", {});
            return;
          }
          if (accepted) await source.ask("visits.count", view);
          throw new Error("Delivery not confirmed");
        },
        look: (period) => source.ask("visits.look", { period }),
      }),
    );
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
    const week = await ask("visits.look", { period: "week" });
    expect(week).toMatchObject({
      status: "partial",
      now: counts,
      before: null,
      pages: accepted ? [{ name: "/offer", count: 1 }] : [],
    });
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
    liveVisits({
      collect: async () => {
        if (offline) throw new Error("Pipeline offline");
        await source.site.runJob("visits.check", {});
      },
      look: (period) => source.ask("visits.look", { period }),
    }),
    (message) => retry.push(message),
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
