import { siteFormat } from "@repo/definition";
import type { OperationsOf } from "@repo/module/contract";
import { openModules } from "@repo/testing/modules";
import * as Layer from "effect/Layer";
import { expect, it } from "vitest";

import type { visits } from "../../src/contract.ts";
import { visitsModule } from "../../src/runtime.ts";

async function open(time: string) {
  const clock = { now: Date.parse(time) };
  const site = await openModules({
    modules: [visitsModule],
    layer: Layer.empty,
    clock,
    definition: {
      format: siteFormat,
      name: "A school",
      languages: ["en"],
      timeZone: "Asia/Kolkata",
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
    before: { views: 1, visits: 1 },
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
  expect(week.points.at(-1)).toEqual({ day: "2026-12-31", visits: 1, before: null });
});

it("keeps two whole years for comparison and forgets older days", async () => {
  const { clock, ask, site } = await open("2024-02-29T12:00:00Z");
  await ask("visits.count", { page: "/leap", arrival });
  clock.now = Date.parse("2024-03-01T00:00:00Z");
  await ask("visits.count", { page: "/spring", arrival });
  clock.now = Date.parse("2026-03-31T10:00:00Z");
  await site.runJob("visits.forget", {});
  const year = await ask("visits.look", { period: "year" });
  expect(year).toMatchObject({
    first: "2025-03-01",
    last: "2026-02-28",
    before: { views: 1, visits: 1 },
  });
  expect(year.points[0]).toEqual({ day: "2025-03-01", visits: 0, before: 1 });
  expect(await site.rows("SELECT DISTINCT day FROM pakshi_visits")).toEqual([
    { day: "2024-03-01" },
  ]);
});

it("bounds new page names without losing repeat views of pages already counted", async () => {
  const { clock, ask, site } = await open("2026-04-05T08:00:00Z");
  for (let i = 0; i < 1001; i++) {
    if (i % 100 === 0) clock.now += 60_000;
    await ask("visits.count", { page: "/post/" + i, arrival: null });
  }
  await ask("visits.count", { page: "/post/0", arrival: null });
  const report = await ask("visits.look", { period: "today" });
  expect(report.now).toEqual({ views: 1002, visits: 0 });
  expect(report.pages[0]).toEqual({ name: "/post/0", count: 2 });
  expect(
    await site.rows(
      "SELECT count(*) AS size, sum(count) AS total FROM pakshi_visits WHERE list = 'page' AND name <> ''",
    ),
  ).toEqual([{ size: 1000, total: 1001 }]);
});
