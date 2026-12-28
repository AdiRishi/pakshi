import { expect, it } from "vitest";

import { askAsSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

it("counts a dedicated preview's traffic even without a production collector", async () => {
  await openSite(siteOf({}));
  const owner = await openAsOwner();
  await askAsSite("visits.count", { page: "/review", arrival: null }, null, { guest: "reviewer" });
  expect(await owner.call("visits.look", { period: "today" })).toMatchObject({
    status: "partial",
    now: { views: 1, visits: 0 },
    pages: [{ name: "/review", count: 1 }],
  });
});
