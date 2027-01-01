import { expect, it, vi } from "vitest";

import { warnAboutSearch } from "../../src/installation/search-warnings";
import { applyAllowances, readAllowances, reviewAllowances } from "../../src/pages/allowances";
import { openSiteUsage } from "../../src/pages/usage";
import { site } from "../../src/site";
import { invite, local, named, openInstallation } from "../cloud";
import { draw } from "../draw";

const { visitor: admin } = await openInstallation();
const messages = async () =>
  (await local.emails()).filter(({ subject }) => subject.includes("Remote search"));

async function applyLimits(limit: number, organization: number) {
  const { revision } = await admin.run(() => readAllowances({ meter: "search" }));
  const review = await admin.run(() =>
    reviewAllowances({
      meter: "search",
      kind: "defaults",
      revision,
      site: limit,
      organization,
      installation: 765432,
      reason: "Supplier negotiation",
    }),
  );
  expect.assert(review.ok);
  expect(
    await admin.run(() => applyAllowances({ meter: "search", token: review.value.token })),
  ).toMatchObject({ ok: true });
}

it("shows a shared pause to a site reader without sharing the operator's totals or reason", async () => {
  const before = await messages();
  const shop = await invite("store", ["site.read", "releases.deploy"]);
  await shop.deploy("one");
  await applyLimits(30, 0);
  const report = await shop.visitor.run(() => openSiteUsage({ name: "store-site", days: 7 }));
  expect(report?.search).toMatchObject({ limit: 30, remaining: 0, limiting: ["organization"] });
  expect(JSON.stringify(report)).not.toMatch(/765432|Supplier negotiation/u);
  const page = await draw(shop.visitor, "/sites/store-site/usage");
  expect(page.text).toContain("Organization limit");
  expect(page.text).toContain("Hybrid search can still return local word matches.");
  expect(page.text).toContain("Semantic search needs a remote request for new results.");
  expect(page.text).toContain("Ask the installation administrator");
  expect(page.text).toContain("Monthly reset");
  expect((await draw(admin, "/installation/usage")).text).toContain("Remote search warnings");
  expect(await messages()).toEqual(before);
});

it("keeps an operator warning available after owner retries consume their allowance", async () => {
  const shop = await invite("cafe");
  await shop.deploy("one");
  const before = (await messages()).length;
  await applyLimits(0, 50);
  {
    const send = site.system.email.send.bind(site.system.email);
    using queue = vi.spyOn(site.system.email, "send");
    queue.mockImplementation(async (message) => {
      if (message.to !== named) throw new Error("Owner mail unavailable");
      await send(message);
    });
    for (let n = 0; n < 12; n++) await admin.run(warnAboutSearch);
  }
  await applyLimits(0, 0);
  await admin.run(warnAboutSearch);
  const alerts = (await messages()).slice(before);
  expect(alerts.map(({ to }) => to)).toEqual([named, named]);
  expect(alerts[1]?.text).toContain("Organization of cafe");
  await applyLimits(10, 10);
  expect((await draw(admin, "/installation/usage")).text).not.toContain("Remote search warnings");
});
