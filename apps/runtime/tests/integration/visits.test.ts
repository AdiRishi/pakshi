import { expect, it } from "vitest";

import {
  askAsSite,
  onSite,
  openAsOwner,
  openAsColleague,
  openSite,
  openStudio,
  siteOf,
} from "../support/studio.ts";

it("adds an internal view to the staff report without starting a second visit", async () => {
  await openSite(siteOf({}));
  const owner = await openAsOwner();
  const opened = await askAsSite(
    "visits.count",
    { page: "/", arrival: { country: "MU", website: "news.example" } },
    null,
    { guest: "reader" },
  );
  expect(opened.headers.get("Pakshi-Remember-Guest")).toBeNull();
  const send = (body: string, from = "same-origin") =>
    onSite("/pakshi/visit", { method: "POST", headers: { "Sec-Fetch-Site": from }, body });
  expect((await send("/story")).status).toBe(204);
  await send("/story?token=private");
  await send("/elsewhere", "cross-site");
  expect(await owner.call("visits.look", { period: "today" })).toMatchObject({
    now: { visits: 1, views: 2 },
    pages: [
      { name: "/", count: 1 },
      { name: "/story", count: 1 },
    ],
    websites: [{ name: "news.example", count: 1 }],
    countries: [{ name: "MU", count: 1 }],
  });
});

it("keeps shared dashboards behind the site analytics permission and protects a colleague's newer edit", async () => {
  await openSite(
    siteOf({
      roles: {
        tutor: { label: "Tutor", can: ["people.read"] },
        analyst: { label: "Analyst", can: ["website.analytics"] },
      },
      analytics: { events: { "lesson.started": { level: ["beginner", "advanced"] } } },
    }),
  );
  const owner = await openAsOwner();
  const tutor = await openAsColleague(owner, "Tutor", "tutor");
  const analyst = await openAsColleague(owner, "Analyst", "analyst");
  const { first, last } = await owner.call("visits.look", { period: "today" });
  const query = { first, last, cards: [{ kind: "counts", match: {}, by: "event" }] } as const;
  const dashboard = { name: "Classes", query };
  const stored = await analyst.call("visits.save_dashboard", { dashboard });
  if (typeof stored === "string") throw new Error(stored);
  const { id, revision } = stored;
  const replace = { id, revision };
  for (const reader of [tutor, openStudio()]) {
    const denied = { code: reader === tutor ? "not_allowed" : "signed_out" };
    await expect(reader.call("visits.dashboards", {})).rejects.toMatchObject(denied);
    await expect(reader.call("visits.explore", { query })).rejects.toMatchObject(denied);
    await expect(reader.call("visits.save_dashboard", { dashboard })).rejects.toMatchObject(denied);
    await expect(reader.call("visits.delete_dashboard", replace)).rejects.toMatchObject(denied);
  }
  expect(await (await askAsSite("visits.explore", { query }, null)).json()).toMatchObject({
    refused: { code: "invalid" },
  });
  const invalid = { ...query, sql: "SELECT 1" };
  await expect(owner.call("visits.explore", { query: invalid })).rejects.toMatchObject({
    code: "invalid",
  });
  await expect(
    owner.call("visits.explore", { query: { ...query, first: "2026-01-01", last: "2026-04-03" } }),
  ).rejects.toMatchObject({ code: "invalid" });
  await askAsSite("visits.count", { page: "/classes", arrival: null }, null, { guest: "visitor" });
  expect(await analyst.call("visits.explore", { query })).toMatchObject({
    series: [{ rows: [{ label: "page.view", count: 1 }] }],
  });
  const next = { ...dashboard, name: "Lessons" };
  expect(await owner.call("visits.save_dashboard", { dashboard: next, replace })).toEqual({
    id,
    revision: 2,
    dashboard: next,
  });
  expect(await analyst.call("visits.save_dashboard", { dashboard, replace })).toBe("changed");
  expect(await analyst.call("visits.delete_dashboard", replace)).toBe(false);
  expect(await analyst.call("visits.dashboards", {})).toMatchObject({
    saved: [{ id, revision: 2, dashboard: next }],
    events: { "lesson.started": { level: ["beginner", "advanced"] } },
  });
  expect(await analyst.call("visits.delete_dashboard", { id, revision: 2 })).toBe(true);
  expect((await owner.call("visits.dashboards", {})).saved).toEqual([]);
});
