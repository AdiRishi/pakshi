import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { warnAboutMail } from "../../src/installation/search-warnings";
import { readAllowances, reviewAllowances, applyAllowances } from "../../src/pages/allowances";
import { readDeeds } from "../../src/pages/installation";
import { openSiteUsage } from "../../src/pages/usage";
import { site } from "../../src/site";
import { invite, local, named, openInstallation } from "../cloud";
import { draw } from "../draw";

it("keeps mail policy with administrators and tells only the affected owner and operator about a pause", async () => {
  const { visitor: admin } = await openInstallation();
  const shop = await invite("pottery");
  const other = await invite("glass");
  await shop.deploy("one");
  await other.deploy("one");
  const meter = "letter";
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
      reason: "Investigating duplicate letters",
    });
  expect(await shop.visitor.run(review)).toMatchObject({ ok: false });
  const proposal = await admin.run(review);
  expect.assert(proposal.ok);
  expect(
    proposal.value.sites
      .filter(({ remaining }) => remaining === 0)
      .map(({ projectId }) => projectId),
  ).toEqual([shop.projectId]);
  const token = proposal.value.token;
  expect(await shop.visitor.run(() => applyAllowances({ meter, token }))).toMatchObject({
    ok: false,
  });
  expect(await admin.run(() => applyAllowances({ meter: "code", token }))).toMatchObject({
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
  expect(report?.mail).toContainEqual(
    expect.objectContaining({ meter, remaining: 0, roomAt: null }),
  );
  expect(JSON.stringify(report)).not.toContain("Investigating duplicate letters");
  const page = await draw(shop.visitor, "/sites/pottery-site/usage");
  expect(page.text).toContain("A limit must change");
  expect(page.text).toContain("Ask the installation administrator to review the email limits.");
  await admin.run(warnAboutMail);
  await admin.run(warnAboutMail);
  await local.advance("5 minutes");
  const alerts = (await local.emails()).filter(({ subject }) => subject.startsWith("Letters on "));
  expect(alerts.map(({ to }) => to).toSorted()).toEqual([named, "pottery@example.com"]);
  const history = await admin.run(() => readDeeds({ area: "installation" }));
  expect(history.items.filter(({ what }) => what === "limits.mail_paused")).toHaveLength(1);
});

it("delivers a warning first observed after reset once, even if the queue reply is lost", async () => {
  const { visitor: admin } = await openInstallation();
  const shop = await invite("linen");
  const assignment = await shop.assignment({ ownership: 0 });
  expect.assert(assignment);
  const { projectId, organizationId, ownership, since } = assignment;
  const until = await admin.run(async () => site.now().getTime());
  using readings = vi.spyOn(env.ENGINE, "mailWarnings");
  readings.mockResolvedValue([
    {
      meter: "notice",
      until,
      installation: null,
      sites: [
        {
          owner: { projectId, organizationId, ownership, since },
          site: "spent",
          organization: null,
        },
      ],
    },
  ]);
  const warn = () => admin.run(warnAboutMail);
  {
    const send = site.system.email.send.bind(site.system.email);
    using queue = vi.spyOn(site.system.email, "send");
    queue.mockImplementation(async (message) => {
      await send(message);
      throw new Error("Lost queue reply");
    });
    await warn();
  }
  await local.advance("5 minutes");
  await warn();
  const sent = (await local.emails()).filter(({ subject }) => subject.startsWith("Notices on "));
  expect(sent.map(({ to }) => to).toSorted()).toEqual([named, "linen@example.com"]);
  expect(sent[0]?.text).toContain("reached the limit");
  expect(sent[0]?.text).toContain("reset on");
  const history = await admin.run(() => readDeeds({ area: "installation" }));
  expect(history.items.filter(({ what }) => what === "limits.mail_spent")).toHaveLength(1);
});
