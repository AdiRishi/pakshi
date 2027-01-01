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

it.each(["before", "after"] as const)(
  "recovers the confirmed widget when interrupted %s the first Runtime upload",
  async (when) => {
    const shop = openShop();
    const build = buildOf("one", { turnstile: true });
    await shop.stopAt(build, when, (request) => {
      const url = new URL(request.url);
      return url.pathname.endsWith("/shop-runtime/versions") && url.searchParams.has("deploy");
    });
    const [widget] = shop.account.widgets.values();
    expect.assert(widget);
    const unrelated = { ...widget, sitekey: "unrelated", domains: ["another.example"] };
    shop.account.widgets.set(unrelated.sitekey, unrelated);
    await shop.deploy(build, "new");
    expect(shop.account.widgets.size).toBe(2);
    expect(shop.account.widgets.get(unrelated.sitekey)).toEqual(unrelated);
    expect(bindingOf(shop.account.liveVersion("shop-runtime")!, "PAKSHI_WIDGET")?.text).toBe(
      widget.sitekey,
    );
  },
);

it("removes the widget of an interrupted upgrade even when the old Runtime never used it", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("old"));
  await shop.stopAt(
    buildOf("protected", { turnstile: true }),
    "before",
    (request) =>
      request.method === "POST" && new URL(request.url).pathname.endsWith("/shop-runtime/versions"),
  );
  await shop.destroy();
  expect(shop.account.widgets.size).toBe(0);
});

it("releases a new widget if the account cannot save its sitekey before upload", async () => {
  const { account } = openShop();
  const unwritable = openShop({
    ...account,
    async fetch(input, init) {
      const request = new Request(input, init);
      if (
        request.method === "PUT" &&
        decodeURIComponent(new URL(request.url).pathname).includes("/objects/pakshi/turnstile/")
      )
        return Response.json(
          { success: false, errors: [{ code: 10000, message: "Permission denied" }] },
          { status: 403 },
        );
      return account.fetch(request);
    },
  });
  const build = buildOf("protected", { turnstile: true });
  await expect(unwritable.deploy(build)).rejects.toThrow(/bucket|Storage/);
  expect(account.widgets.size).toBe(0);
  await openShop(account).deploy(build);
  expect(account.widgets.size).toBe(1);
});
