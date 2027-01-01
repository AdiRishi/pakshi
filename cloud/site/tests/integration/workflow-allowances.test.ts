import { expect, it } from "vitest";

import { warnAboutWorkflows } from "../../src/installation/search-warnings";
import { readAllowances, reviewAllowances, applyAllowances } from "../../src/pages/allowances";
import { readDeeds } from "../../src/pages/installation";
import { openSiteUsage } from "../../src/pages/usage";
import { invite, local, named, openInstallation } from "../cloud";
import { draw } from "../draw";

it("restricts workflow changes to administrators and warns only the operator and affected owner", async () => {
  const { visitor: admin } = await openInstallation();
  const shop = await invite("pottery");
  const other = await invite("glass");
  await shop.deploy("one");
  await other.deploy("one");
  const meter = "previewOpen";
  const read = () => readAllowances({ meter });
  await expect(shop.visitor.run(read)).rejects.toMatchObject({ isNotFound: true });
  const { revision } = await admin.run(read);
  const review = () =>
    reviewAllowances({
      meter,
      revision,
      kind: "exception",
      projectId: shop.projectId,
      site: 0,
      reason: "Paused during testing",
    });
  expect(await shop.visitor.run(review)).toMatchObject({ ok: false });
  const proposal = await admin.run(review);
  expect.assert(proposal.ok);
  expect(
    proposal.value.sites
      .filter(({ remaining }) => remaining === 0)
      .map(({ projectId }) => projectId),
  ).toEqual([shop.projectId]);
  const { token } = proposal.value;
  expect(await shop.visitor.run(() => applyAllowances({ meter, token }))).toMatchObject({
    ok: false,
  });
  expect(await admin.run(() => applyAllowances({ meter: "starts", token }))).toMatchObject({
    ok: true,
    value: { kind: "stale" },
  });
  expect(await admin.run(() => applyAllowances({ meter, token }))).toMatchObject({
    ok: true,
    value: { kind: "applied" },
  });
  const report = await shop.visitor.run(() =>
    openSiteUsage({ name: shop.params.project, days: 1 }),
  );
  expect(report?.workflows).toContainEqual(expect.objectContaining({ meter, remaining: 0 }));
  expect(JSON.stringify(report)).not.toContain("Paused during testing");
  const page = await draw(shop.visitor, "/sites/pottery-site/usage");
  expect(page.text).toContain("Preview open runs");
  expect(page.text).toContain("Runs that started before tracking began still use site capacity");
  expect(page.text).toContain("New starts and restarts wait for capacity. Active runs continue.");
  expect((await draw(admin, "/installation/usage")).text).toContain("Preview open runs");
  await admin.run(warnAboutWorkflows);
  await admin.run(warnAboutWorkflows);
  await local.advance("5 minutes");
  const alerts = (await local.emails()).filter(({ subject }) =>
    subject.startsWith("Open preview workflows on "),
  );
  expect(alerts.map(({ to }) => to).toSorted()).toEqual([named, "pottery@example.com"]);
  const history = await admin.run(() => readDeeds({ area: "installation" }));
  expect(history.items.filter(({ what }) => what === "limits.workflows_paused")).toHaveLength(1);
});
