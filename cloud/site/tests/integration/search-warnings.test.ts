import { expect, it } from "vitest";

import {
  applySearchAllowances,
  readSearchAllowances,
  reviewSearchAllowances,
} from "../../src/pages/search-allowances";
import { openSiteUsage } from "../../src/pages/usage";
import { invite, local, openInstallation } from "../cloud";
import { draw } from "../draw";

const { visitor: admin } = await openInstallation();
const messages = async () =>
  (await local.emails()).filter(({ subject }) => subject.includes("Remote search"));

it("shows a shared pause to a site reader without sharing the operator's totals or reason", async () => {
  const shop = await invite("store", ["site.read", "releases.deploy"]);
  await shop.deploy("one");
  const { revision } = await admin.run(() => readSearchAllowances());
  const review = await admin.run(() =>
    reviewSearchAllowances({
      kind: "defaults",
      revision,
      site: 30,
      organization: 0,
      installation: 765432,
      reason: "Supplier negotiation",
    }),
  );
  expect.assert(review.ok);
  expect(await admin.run(() => applySearchAllowances({ token: review.value.token }))).toMatchObject(
    { ok: true },
  );
  const report = await shop.visitor.run(() => openSiteUsage({ name: "store-site", days: 7 }));
  expect(report?.search).toMatchObject({ limit: 30, remaining: 0, limiting: ["organization"] });
  expect(JSON.stringify(report)).not.toMatch(/765432|Supplier negotiation/u);
  const page = await draw(shop.visitor, "/sites/store-site/usage");
  expect(page.text).toContain("Organization limit");
  expect(page.text).toContain("Visitors now get local word matches only.");
  expect(page.text).toContain("Ask the installation administrator");
  expect(page.text).toContain("Monthly reset");
  expect((await draw(admin, "/installation/usage")).text).toContain("Remote search warnings");
  expect(await messages()).toEqual([]);
});
