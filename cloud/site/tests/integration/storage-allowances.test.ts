import { expect, it } from "vitest";

import { warnAboutStorage } from "../../src/installation/search-warnings";
import { readAllowances, reviewAllowances, applyAllowances } from "../../src/pages/allowances";
import { readDeeds } from "../../src/pages/installation";
import { openSiteUsage } from "../../src/pages/usage";
import { invite, local, named, openInstallation, showBuild } from "../cloud";
import { draw } from "../draw";

it("reports the first preview's storage before the site goes live", async () => {
  const shop = await invite("first-pottery");
  await showBuild(shop, "one");
  const report = await shop.visitor.run(() =>
    openSiteUsage({ name: shop.params.project, days: 1 }),
  );
  expect(report?.storage).toMatchObject([{ preview: false }, { preview: true, used: 0 }]);
});

it("pauses pooled previews without stopping live uploads or alerting unrelated owners", async () => {
  const { visitor: admin } = await openInstallation();
  const shop = await invite("pottery");
  const other = await invite("glass");
  await shop.deploy("one");
  await other.deploy("one");
  const meter = "storage";
  const read = () => readAllowances({ meter });
  await expect(shop.visitor.run(read)).rejects.toMatchObject({ isNotFound: true });
  const { revision } = await admin.run(read);
  const review = () =>
    reviewAllowances({
      meter,
      revision,
      kind: "exception",
      projectId: shop.projectId,
      site: 1_073_741_824,
      previews: 0,
      reason: "Check the preview inventory",
    });
  expect(await shop.visitor.run(review)).toMatchObject({ ok: false });
  const proposal = await admin.run(review);
  expect.assert(proposal.ok);
  expect(
    proposal.value.sites
      .filter((site) => site.previews?.remaining === 0)
      .map(({ projectId }) => projectId),
  ).toEqual([shop.projectId]);
  const token = proposal.value.token;
  const apply = () => applyAllowances({ meter, token });
  expect(await shop.visitor.run(apply)).toMatchObject({ ok: false });
  expect(await admin.run(apply)).toMatchObject({ ok: true, value: { kind: "applied" } });
  const report = await shop.visitor.run(() =>
    openSiteUsage({ name: shop.params.project, days: 1 }),
  );
  expect(report?.storage).toMatchObject([
    { preview: false, remaining: 1_073_741_824 },
    { preview: true, remaining: 0, warnings: { site: "paused" } },
  ]);
  expect(JSON.stringify(report)).not.toContain("Check the preview inventory");
  const page = await draw(shop.visitor, "/sites/pottery-site/usage");
  expect(page.text).toContain("All previews of a site");
  expect(page.text).toContain("Cancel unfinished uploads");
  await admin.run(warnAboutStorage);
  await admin.run(warnAboutStorage);
  await local.advance("5 minutes");
  const alerts = (await local.emails()).filter(({ subject }) =>
    subject.startsWith("Preview storage on "),
  );
  expect(alerts.map(({ to }) => to).toSorted()).toEqual([named, "pottery@example.com"]);
  const history = await admin.run(() => readDeeds({ area: "installation" }));
  expect(history.items.filter(({ what }) => what === "limits.storage_paused")).toHaveLength(1);
});
