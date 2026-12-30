import { expect, it } from "vitest";

import { buildOf, openShop } from "../shop.ts";

const scoped = {
  collections: {
    branches: { made: "records", fields: { name: { kind: "text" } } },
    requests: {
      made: "records",
      fields: { branch: { kind: "reference", to: "branches" } },
      staffScope: "branch",
    },
  },
} as const;

it("refuses the first restriction with a Runtime that only understands the format", async () => {
  const shop = openShop();
  await expect(shop.plan(buildOf("new", scoped))).rejects.toThrow(/staffScope/u);
});

it("keeps the serving Worker when a replacement cannot enforce the active restriction", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("protected", scoped), "capable");
  const worker = shop.account.liveVersion("shop-runtime")?.id;
  await expect(shop.plan(buildOf("old"))).rejects.toThrow(/staffScope/u);
  await expect(shop.deploy(buildOf("old"))).rejects.toThrow(/staffScope/u);
  expect(shop.account.liveVersion("shop-runtime")?.id).toBe(worker);
  expect(await shop.page()).toMatchObject({ page: "protected", release: 1 });
  await shop.deploy(buildOf("updated", scoped), "capable upgrade");
  expect(await shop.page()).toMatchObject({ page: "updated", release: 2 });
});

it("checks the live restriction even when the owner builds an unscoped site", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("protected", scoped), "capable");
  await expect(shop.checkRuntime(buildOf("old"), "legacy")).rejects.toThrow(/staffScope/u);
});

it("refuses rollback to an incapable pin even with a capable live Runtime", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("old"));
  await shop.deploy(buildOf("ready"), "capable");
  await shop.deploy(buildOf("protected", scoped), "capable");
  await expect(shop.rollBack(1)).rejects.toThrow(/staffScope/u);
  expect(await shop.page()).toMatchObject({ page: "protected", release: 3 });
});

it("requires a retained pin for rollback while staff access is restricted", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("first", scoped), "capable");
  await shop.deploy(buildOf("second", scoped), "capable 2");
  await shop.deploy(buildOf("third", scoped), "capable 3");
  await expect(shop.rollBack(1)).rejects.toThrow(/staffScope/u);
  expect(await shop.page()).toMatchObject({ page: "third", release: 3 });
  await shop.rollBack(2);
  expect(await shop.page()).toMatchObject({ page: "second", release: 2 });
});

function withoutLiveStatus(account: ReturnType<typeof openShop>["account"]) {
  return openShop({
    ...account,
    async fetch(input, init) {
      const request = new Request(input, init);
      if (request.url.endsWith("/deploy/status") && !request.headers.has("Pakshi-Version"))
        return new Response("broken", { status: 500 });
      return account.fetch(request);
    },
  });
}

it("keeps the protected Worker when the deployer cannot get status", async () => {
  const shop = openShop();
  const { account } = shop;
  await shop.deploy(buildOf("protected", scoped), "capable");
  const worker = account.liveVersion("shop-runtime")?.id;
  const busy = withoutLiveStatus(account);
  await expect(busy.deploy(buildOf("old"))).rejects.toThrow(/staffScope/u);
  expect(account.liveVersion("shop-runtime")?.id).toBe(worker);
  expect(await shop.page()).toMatchObject({ page: "protected", release: 1 });
});

it("restores a capable Worker if its replacement fails readiness", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("protected", scoped), "capable");
  const worker = shop.account.liveVersion("shop-runtime")?.id;
  await expect(shop.deploy(buildOf("new", scoped), "capable broken shell")).rejects.toMatchObject({
    _tag: "NoAnswer",
  });
  expect(shop.account.liveVersion("shop-runtime")?.id).toBe(worker);
  expect(await shop.page()).toMatchObject({ page: "protected", release: 1 });
});

it("accepts legacy status for an ordinary site but never as proof for a scoped release", async () => {
  const shop = openShop();
  const { account } = shop;
  const older = openShop({
    ...account,
    async fetch(input, init) {
      const request = new Request(input, init);
      const response = await account.fetch(request);
      if (!request.url.endsWith("/deploy/status")) return response;
      const status: unknown = await response.json();
      if (!status || typeof status !== "object") throw new Error("Missing status");
      return Response.json({ ...status, staffScope: undefined });
    },
  });
  await older.deploy(buildOf("first"));
  await older.deploy(buildOf("ready"), "capable");
  await expect(older.deploy(buildOf("protected", scoped), "capable")).rejects.toThrow(
    /staffScope/u,
  );
  expect(await shop.page()).toMatchObject({ page: "ready", release: 2 });
});

it("recovers and repairs an ordinary site while its live Runtime cannot report status", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("original"), "old");
  const { account } = shop;
  const before = account.liveVersion("shop-runtime")?.id;
  const busy = withoutLiveStatus(account);
  await expect(busy.deploy(buildOf("new"), "broken shell")).rejects.toMatchObject({
    _tag: "NoAnswer",
  });
  expect(account.liveVersion("shop-runtime")?.id).toBe(before);
  expect(await shop.page()).toMatchObject({ page: "original" });
  await busy.deploy(buildOf("new"), "fixed");
  expect(await shop.page()).toMatchObject({ page: "new" });
});

async function legacyShop(format: number) {
  const shop = openShop();
  const { account } = shop;
  await shop.deploy(buildOf("original", { format }), "old");
  const worker = account.liveVersion("shop-runtime");
  if (!worker) throw new Error("Missing Runtime");
  Object.assign(worker, { annotations: { "workers/tag": "build=old secrets=0" } });
  return { shop, busy: withoutLiveStatus(account), worker };
}

it("repairs a silent pre-scope installation without Runtime metadata", async () => {
  const { shop, busy } = await legacyShop(5);
  await busy.deploy(buildOf("new"), "fixed");
  expect(await shop.page()).toMatchObject({ page: "new" });
});

it("refuses an unknown format 6 installation without status or Runtime metadata", async () => {
  const { shop, busy, worker } = await legacyShop(6);
  await expect(busy.deploy(buildOf("new"), "fixed")).rejects.toThrow(/staffScope/u);
  expect(shop.account.liveVersion("shop-runtime")?.id).toBe(worker.id);
});

it("requires an unscoped Runtime upgrade before adding the first staff restriction", async () => {
  const shop = openShop();
  const current = buildOf("ordinary");
  const next = buildOf("protected", scoped);
  await shop.deploy(current, "old");
  const worker = shop.account.liveVersion("shop-runtime")?.id;
  const steps = /current unscoped definition.*then deploy.*staffScope/iu;
  await expect(shop.deploy(next, "capable")).rejects.toThrow(steps);
  expect(shop.account.liveVersion("shop-runtime")?.id).toBe(worker);
  expect(await shop.page()).toMatchObject({ page: "ordinary", release: 1 });
  await shop.deploy(current, "capable");
  await shop.deploy(next, "capable");
  expect(await shop.page()).toMatchObject({ page: "protected", release: 3 });
});

it("checks the live Runtime before an owner packages the first restriction", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("ordinary"));
  await expect(shop.checkRuntime(buildOf("protected", scoped), "capable")).rejects.toThrow(
    /current unscoped definition/u,
  );
});

it("requires the capable version to be live even if it is already installed", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("ordinary"), "old");
  const invalid = buildOf("invalid", { payments: { currencies: { GBP: "strype" } } });
  await expect(shop.deploy(invalid, "capable")).rejects.toThrow("strype");
  const worker = shop.account.liveVersion("shop-runtime")?.id;
  await expect(shop.deploy(buildOf("new", scoped), "capable upgrade")).rejects.toThrow(
    /current unscoped definition/u,
  );
  expect(shop.account.liveVersion("shop-runtime")?.id).toBe(worker);
  expect(await shop.page()).toMatchObject({ page: "ordinary", release: 1 });
});
