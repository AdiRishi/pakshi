import { bindingOf } from "@repo/testing/cloudflare";
import { expect, it } from "vitest";

import { buildOf, openShop } from "../shop.ts";

it("opts an existing site into Managed verification without sharing the secret with site code", async () => {
  const shop = openShop();
  const { account } = shop;
  await shop.deploy(buildOf("old"));
  expect(account.widgets.size).toBe(0);
  const build = buildOf("new", { turnstile: true });
  await shop.deploy(build);
  const [widget] = account.widgets.values();
  expect.assert(widget);
  expect(widget).toMatchObject({
    domains: ["shop.try.workers.dev"],
    mode: "managed",
    clearance_level: "no_clearance",
  });
  const runtime = () => account.liveVersion("shop-runtime")!;
  expect(bindingOf(runtime(), "PAKSHI_WIDGET_SECRET")?.text).toBe(widget.secret);
  expect(JSON.stringify(account.liveVersion("shop")?.bindings)).not.toContain(widget.secret);
  expect(await shop.deploy(build)).toMatchObject({ changed: false });
  expect((await shop.addDomain("www.shop.example")).ready).toBe(true);
  expect(account.widgets.get(widget.sitekey)?.domains).toContain("www.shop.example");
  await shop.removeDomain("www.shop.example");
  expect(account.widgets.get(widget.sitekey)?.domains).toEqual(["shop.try.workers.dev"]);
  await shop.destroy();
  expect(account.widgets.size).toBe(0);
});

it("refreshes a rotated secret even when the site build has not changed", async () => {
  const shop = openShop();
  const build = buildOf("site", { turnstile: true });
  await shop.deploy(build);
  const [widget] = shop.account.widgets.values();
  expect.assert(widget);
  widget.secret = "rotated";
  widget.modified_on = "2026-12-20T00:00:00Z";
  await shop.deploy(build);
  expect(bindingOf(shop.account.liveVersion("shop-runtime")!, "PAKSHI_WIDGET_SECRET")?.text).toBe(
    "rotated",
  );
  expect(JSON.stringify(shop.account.liveVersion("shop")?.bindings)).not.toContain("rotated");
});

it("leaves a working installation alone when another site runs out of widgets", async () => {
  const shop = openShop();
  const { account } = shop;
  await shop.deploy(buildOf("site", { turnstile: true }));
  const [widget] = account.widgets.values();
  expect.assert(widget);
  for (let i = 1; i < 20; i++) account.widgets.set("key" + i, { ...widget, sitekey: "key" + i });
  await expect(
    openShop(account, "other").deploy(buildOf("other", { turnstile: true })),
  ).rejects.toThrow(/20 widgets/);
  expect(account.widgets.size).toBe(20);
  expect(bindingOf(account.liveVersion("shop-runtime")!, "PAKSHI_WIDGET")?.text).toBe(
    widget.sitekey,
  );
});
