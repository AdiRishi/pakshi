import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import { askAsSite, openAsOwner, openSite, settle, siteOf } from "../support/studio.ts";

async function receive(parcel: string, wrong: string | null = null) {
  const response = await askAsSite(
    "webhooks.received",
    { webhook: "arrived", id: "shipment", body: { parcel }, headers: {}, wrong },
    null,
  );
  expect(response.status).toBe(200);
}

it("delivers only the correction when the sender amends a shipment during the staff check", async () => {
  await openSite(siteOf({}));
  const owner = await openAsOwner();
  await receive("tea", "Unknown parcel");
  const problem = (await owner.call("attention.list", {})).find((item) => item.failedJobs);
  assert.isDefined(problem?.failedJobs);
  await owner.call("jobs.run_again", { ids: problem.failedJobs.ids });

  await env.SITE.fetch("https://site/hold-webhook");
  const pending = settle();
  try {
    await env.SITE.fetch("https://site/webhook-received");
    await receive("rice");
  } finally {
    await env.SITE.fetch("https://site/release-webhook");
    await pending;
  }
  const arrivals = await env.SITE.fetch("https://site/arrivals");
  expect(await arrivals.json()).toEqual(["rice"]);
});
