import { expect, it } from "vitest";

import { openInstallationUsage, openSiteUsage, setTraffic } from "../../src/pages/usage";
import { intercept, invite, openInstallation } from "../cloud";
import { draw } from "../draw";

it("limits traffic changes to an administrator and shows site members only the effect", async () => {
  const { visitor: admin, id } = await openInstallation();
  const shop = await invite("maps");
  await shop.deploy("one");
  const name = shop.params.project;
  const all = () => admin.run(() => openInstallationUsage({ days: 7 }));
  const initial = await all();
  expect(initial.deployment).toBe("observe");
  const input = {
    name,
    grant: initial.grant,
    revision: 0,
    ownership: 0,
    deployment: "observe",
    current: "observe",
    choice: "pilot",
    reason: "Festival trial",
  } as const;
  expect(await shop.visitor.run(() => setTraffic(input))).toMatchObject({ ok: false });
  expect(await admin.run(() => setTraffic(input))).toMatchObject({
    ok: true,
    value: { revision: 1 },
  });
  expect(await admin.run(() => setTraffic(input))).toMatchObject({ ok: false });
  const current = (await all()).items.find((item) => item.name === name)?.traffic;
  expect(current).toMatchObject({
    mode: "pilot",
    policy: { accountId: id, reason: "Festival trial", previous: { choice: "inherit" } },
  });
  const report = await shop.visitor.run(() => openSiteUsage({ name, days: 7 }));
  expect(report?.traffic).toMatchObject({ mode: "pilot" });
  expect(report?.traffic).not.toHaveProperty("policy");
  const visible = (await draw(shop.visitor, `/sites/${name}/usage`)).text;
  expect(visible).toContain("100 ms CPU and 50 subrequests");
  expect(visible).not.toContain("Festival trial");
  const controls = (await draw(admin, "/installation/usage")).text;
  expect(controls).toContain("Change traffic limits");
  expect(controls).toContain("Festival trial");
  expect(
    await admin.run(() =>
      setTraffic({
        ...input,
        revision: 1,
        current: "pilot",
        choice: "inherit",
        reason: "Festival ended",
      }),
    ),
  ).toMatchObject({ ok: true, value: { revision: 2 } });
  expect((await all()).items.find((item) => item.name === name)?.traffic?.mode).toBe("observe");
});

it("keeps the rest of Usage readable when Edge settings cannot be confirmed", async () => {
  const { visitor } = await openInstallation();
  const shop = await invite("vases");
  await shop.deploy("one");
  const restore = intercept(({ url }) =>
    url.endsWith("/workers/scripts/try-edge/settings")
      ? Response.json(
          { success: false, errors: [{ code: 10000, message: "Denied" }] },
          { status: 403 },
        )
      : undefined,
  );
  const read = () => draw(shop.visitor, "/sites/vases-site/usage");
  const site = await read();
  expect(site.text).toContain("Edge traffic limits are unverified");
  expect(site.text).not.toContain("ms CPU");
  expect(site.text).toContain("No readings");
  const page = await draw(visitor, "/installation/usage");
  expect(page.text).toContain("Check the host installation before changing limits");
  expect(page.text).not.toContain("Change traffic limits");
  expect(page.text).not.toContain("ms CPU");
  restore();
  expect((await read()).text).toContain("Observe bursts");
});
