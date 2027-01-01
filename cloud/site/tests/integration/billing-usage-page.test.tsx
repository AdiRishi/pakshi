import { epochMillis, hour } from "@repo/definition/time";
import { isNotFound } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { chooseAdministrator } from "../../src/pages/people";
import { openInstallationUsage, refreshBilling } from "../../src/pages/usage";
import { invite, named, openInstallation } from "../cloud";
import { draw } from "../draw";

const { visitor: admin } = await openInstallation();
const refresh = () => refreshBilling({ days: 31 });
const report = () => openInstallationUsage({ days: 31, cursor: null });

it("limits account charges and refresh to the delegated administrator", async () => {
  const owner = await invite("clay", ["site.read", "releases.deploy"]);
  const viewer = owner.visitor;
  await owner.deploy("one");
  const address = "/installation/usage?days=31";
  const since = epochMillis("2026-12-01T00:00:00Z");
  const until = epochMillis("2027-01-01T00:00:00Z");
  const reading = {
    metric: "basin.scanned",
    unit: "bytes",
    observedAt: until,
    ageMs: 2 * hour,
    stale: true,
  };
  let imported = false;
  using service = vi.spyOn(env.ENGINE, "readBilling");
  service.mockImplementation(async (email, days, update) => {
    if (email !== named || days !== 31) return null;
    if (update) imported = true;
    return {
      account: "shared-account",
      since,
      until,
      usage: { status: "complete", previous: null, rows: [{ ...reading, quantity: 50_000 }] },
      cost: imported
        ? {
            status: "denied",
            previous: null,
            rows: [{ ...reading, currency: "USD", amount: "0.10", allocation: null }],
          }
        : { status: null, previous: null, rows: [] },
      fixedFees: [],
    };
  });
  await expect(viewer.run(report)).rejects.toSatisfy(isNotFound);
  expect(await viewer.run(refresh)).toMatchObject({ ok: false });
  const site = await draw(viewer, "/sites/clay-site/usage");
  expect(site.text).toContain("No readings");
  expect(site.text).not.toContain("shared-account");
  expect((await draw(admin, address)).text).toContain("Refresh Cloudflare");
  expect(await admin.run(refresh)).toMatchObject({ ok: true });
  const page = await draw(admin, address);
  expect(page.text).toContain("shared-account");
  expect(page.text).toContain("50,000 bytes");
  expect(page.text).toContain("Access denied");
  expect(page.text).toContain("Unassigned 0.10 USD");
  expect(page.text).toContain("120 min");
  expect(
    await admin.run(() => chooseAdministrator({ id: owner.accountId, isOne: true })),
  ).toMatchObject({ ok: true });
  expect((await draw(viewer, address)).text).not.toContain("shared-account");
  expect(await viewer.run(refresh)).toMatchObject({ ok: false });
});

it("withholds the account report when administration ends during a read", async () => {
  const second = await invite("second");
  const id = second.accountId;
  expect(await admin.run(() => chooseAdministrator({ id, isOne: true }))).toMatchObject({
    ok: true,
  });
  using service = vi.spyOn(env.ENGINE, "readBilling");
  service.mockImplementation(async () => {
    await admin.run(() => chooseAdministrator({ id, isOne: false }));
    return {
      account: "shared-account",
      since: epochMillis("2026-12-01T00:00:00Z"),
      until: epochMillis("2027-01-01T00:00:00Z"),
      usage: { status: "empty", previous: null, rows: [] },
      cost: { status: "empty", previous: null, rows: [] },
      fixedFees: [],
    };
  });
  await expect(second.visitor.run(report)).rejects.toSatisfy(isNotFound);
});

it("dates the stale charge separately from current usage after a denied refresh", async () => {
  const until = epochMillis("2027-01-02T00:00:00Z");
  const observation = { metric: "workers_standard_requests", unit: "Requests" };
  using service = vi.spyOn(env.ENGINE, "readBilling");
  service.mockResolvedValue({
    account: "shared-account",
    since: epochMillis("2027-01-01T00:00:00Z"),
    until,
    usage: {
      status: "complete",
      previous: null,
      rows: [{ ...observation, quantity: 200000, observedAt: until, ageMs: 0, stale: false }],
    },
    cost: {
      status: "denied",
      previous: {
        since: epochMillis("2026-12-31T00:00:00Z"),
        until: epochMillis("2027-01-01T00:00:00Z"),
      },
      rows: [
        {
          ...observation,
          amount: "-0.05",
          currency: "USD",
          observedAt: until - hour,
          ageMs: hour,
          stale: true,
          allocation: null,
        },
      ],
    },
    fixedFees: [],
  });
  const page = await draw(admin, "/installation/usage?days=1");
  expect(page.text).toContain("Jan 1, 2027 UTC");
  expect(page.text).toContain("200,000 Requests");
  expect(page.text).toMatch(
    /Usage charges Access denied.*Dec 31, 2026 UTC.*Stale.*60 min.*Unassigned -0.05 USD/u,
  );
});
