import { isNotFound } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { moveToOrganization, takeSite } from "../../src/pages/site";
import { openInstallationUsage, openSiteUsage } from "../../src/pages/usage";
import { grant, invite, local, openInstallation, reviewOffer } from "../cloud";
import { draw } from "../draw";

const { visitor: admin } = await openInstallation();
const all = () => openInstallationUsage({ days: 31, cursor: null });

it("separates site grants from installation access, including a transfer", async () => {
  const seller = await invite("pottery");
  const buyer = await invite("ceramics", []);
  const name = seller.params.project;
  const read = () => openSiteUsage({ name, days: 7 });
  expect((await draw(admin, "/installation")).text).toContain("Usage");
  expect((await draw(seller.visitor, "/sites/pottery-site")).menu).toContain("Usage");
  await expect(seller.visitor.run(all)).rejects.toSatisfy(isNotFound);
  await expect(admin.run(read)).rejects.toSatisfy(isNotFound);
  await expect(buyer.visitor.run(read)).rejects.toSatisfy(isNotFound);
  await seller.deploy("one");
  expect((await draw(seller.visitor, "/sites/pottery-site/usage")).text).toContain("No readings");
  const installation = await draw(admin, "/installation/usage");
  expect(installation.text).toContain("Organization of pottery");
  expect(installation.html).not.toContain('href="/sites/pottery-site/usage"');
  expect(
    await seller.visitor.run(() =>
      moveToOrganization({ name, organization: "Organization of ceramics" }),
    ),
  ).toMatchObject({ ok: true });
  const offer = await reviewOffer(buyer, seller);
  await local.advance("1 minute");
  expect(await buyer.visitor.run(() => takeSite(offer))).toMatchObject({ ok: true });
  await expect(seller.visitor.run(read)).rejects.toSatisfy(isNotFound);
  await expect(buyer.visitor.run(read)).rejects.toSatisfy(isNotFound);
  await grant(buyer, buyer.accountId, "site.read", name);
  const current = await seller.assignment({ ownership: 1 });
  expect.assert(current);
  expect(await buyer.visitor.run(read)).toMatchObject({
    since: current.since.getTime(),
    meters: [],
  });
});

it("labels partial attempts and hides the comparison when only one period has readings", async () => {
  const shop = await invite("workshop", ["site.read", "releases.deploy"]);
  await shop.deploy("one");
  const read = env.ENGINE.readSiteUsage;
  using service = vi.spyOn(env.ENGINE, "readSiteUsage");
  service.mockImplementation(async (owners, days) => {
    const reports = await read(owners, days);
    const missing = {
      total: null,
      coverage: "unavailable",
      stale: false,
      gap: null,
      estimate: null,
      observedAt: null,
    } as const;
    return reports.map(({ projectId, report, search, mail, audio }) => ({
      audio,
      mail,
      search,
      projectId,
      previewChecks: [
        {
          previewId: "draft-123",
          meter: "turnstile.form.verified",
          label: "Public forms verified",
          total: 7,
        },
      ],
      report: {
        ...report,
        meters: [
          {
            meter: "search.remote",
            label: "Remote search attempts",
            producer: "search",
            feature: "search",
            aggregation: "total",
            unit: "requests",
            today: {
              ...missing,
              coverage: "partial",
              total: 92,
              observedAt: report.today.since,
              stale: true,
            },
            latestCompleted: missing,
            previousCompleted: missing,
            change: null,
          },
        ],
      },
    }));
  });
  const page = await draw(shop.visitor, "/sites/workshop-site/usage?days=31");
  expect(page.text).toContain("31 days");
  expect(page.html).toMatch(/<a[^>]*aria-current="page"[^>]*>Usage<\/a>/u);
  expect(page.text).toContain("92 Partial, Stale Unpriced");
  expect(page.text).toContain("No comparison");
  expect(page.text).toContain("Dedicated previews");
  expect(page.text).toContain("Turnstile in previews");
  expect(page.text).toContain("draft-123");
  expect(page.text).toContain("Public forms verified");
  expect(page.text).not.toContain("pottery-site");
});
