import { expect, it } from "vitest";

import { askAsSite, onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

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
