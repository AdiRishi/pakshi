import { expect, it } from "vitest";

import { buildOf, openShop } from "../shop.ts";

const refused = "Two tickets share a code. Give them distinct codes by ID.";

function refuseActivation(shop: ReturnType<typeof openShop>, beforeReply?: () => Promise<void>) {
  const { account } = shop;
  return openShop({
    ...account,
    async fetch(input, init) {
      const request = new Request(input, init);
      if (request.url.endsWith("/deploy/activate")) {
        await beforeReply?.();
        return Response.json({ refused }, { status: 422 });
      }
      return account.fetch(request);
    },
  });
}

it("returns visitors to the active release when the Runtime refuses a deployment", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("shared"), "original");
  const strict = buildOf("strict");
  await expect(refuseActivation(shop).deploy(strict, "upgrade")).rejects.toMatchObject({
    _tag: "NotActivated",
    release: 2,
    message: expect.stringContaining("Visitors are back on release 1."),
  });
  expect(await shop.page()).toMatchObject({ page: "shared", release: 1 });
  expect(await shop.status()).toMatchObject({
    release: 1,
    runtime: shop.runtimeVersion("original"),
    unfinished: false,
  });

  await shop.deploy(strict, "upgrade");
  expect(await shop.page()).toMatchObject({ page: "strict", release: 3 });
  expect(await shop.status()).toMatchObject({ release: 3, unfinished: false });
});

it("restores the current secrets after a refused rollback and allows a retry", async () => {
  const shop = openShop();
  const build = (page: string) => buildOf(page, { secrets: ["CRM_KEY"] });
  await shop.setSecret("CRM_KEY", "original", ["CRM_KEY"]);
  await shop.deploy(build("strict"));
  await shop.deploy(build("shared"));
  await shop.setSecret("CRM_KEY", "rotated", ["CRM_KEY"]);

  await expect(refuseActivation(shop).rollBack(1)).rejects.toThrow(refused);
  expect(await shop.page()).toMatchObject({ page: "shared", secrets: { CRM_KEY: "rotated" } });
  expect(await shop.status()).toMatchObject({ release: 2, unfinished: false });

  await shop.rollBack(1);
  expect(await shop.page()).toMatchObject({ page: "strict", secrets: { CRM_KEY: "rotated" } });
  expect(await shop.status()).toMatchObject({ release: 1, unfinished: false });
});

it("keeps the first release available for retry when there is only a placeholder to go back to", async () => {
  const shop = openShop();
  const first = buildOf("first");
  await expect(refuseActivation(shop).deploy(first)).rejects.toThrow(refused);
  expect(await shop.page()).toMatchObject({ page: "first", release: 1 });
  expect(await shop.status()).toMatchObject({ release: 1, unfinished: true });
  await shop.deploy(first);
  expect(await shop.status()).toMatchObject({ release: 1, unfinished: false });
});

it("keeps a newer deployment when a refusal arrives late", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("original"));
  const earlier = refuseActivation(shop, async () => {
    await shop.deploy(buildOf("winner"));
  });
  await expect(earlier.deploy(buildOf("earlier"))).rejects.toThrow(refused);
  expect(await shop.page()).toMatchObject({ page: "winner", release: 3 });
  expect(await shop.status()).toMatchObject({ release: 3, unfinished: false });
});

it("keeps a site secret rotated after the rejected version went live", async () => {
  const shop = openShop();
  const build = (page: string) => buildOf(page, { secrets: ["CRM_KEY"] });
  await shop.setSecret("CRM_KEY", "original", ["CRM_KEY"]);
  await shop.deploy(build("original"));
  const earlier = refuseActivation(shop, () => shop.setSecret("CRM_KEY", "rotated", ["CRM_KEY"]));
  await expect(earlier.deploy(build("strict"))).rejects.toThrow("pakshi status");
  expect(await shop.page()).toMatchObject({ page: "strict", secrets: { CRM_KEY: "rotated" } });
  expect(await shop.status()).toMatchObject({ release: 2, unfinished: true });
  await shop.rollBack(1);
  expect(await shop.page()).toMatchObject({ page: "original", secrets: { CRM_KEY: "rotated" } });
  expect(await shop.status()).toMatchObject({ release: 1, unfinished: false });
});

it.each([
  { path: "/deploy/status", release: 2, unfinished: true },
  { path: "/deploy/status", release: 1, unfinished: false },
  { path: "/", release: 1, unfinished: false },
])(
  "reports an unconfirmed recovery if $path fails while visitors get release $release",
  async ({ path, release, unfinished }) => {
    const shop = openShop();
    await shop.deploy(buildOf("original"));
    let rejected = false;
    const owner = openShop({
      ...shop.account,
      async fetch(input, init) {
        const request = new Request(input, init);
        if (request.url.endsWith("/deploy/activate")) {
          rejected = true;
          return Response.json({ refused }, { status: 422 });
        }
        if (rejected && request.url.endsWith(path) && (await shop.page())?.release === release)
          return new Response("Unavailable", { status: 500 });
        return shop.account.fetch(request);
      },
    });
    const result = owner.deploy(buildOf("strict"));
    await expect(result).rejects.toThrow(refused);
    await expect(result).rejects.toThrow("pakshi status");
    expect(await shop.page()).toMatchObject({ release });
    expect(await shop.status()).toMatchObject({ release, unfinished });
  },
);

it.each([
  { path: "/deploy/status", release: 2, lost: false, error: "SiteChanged" },
  { path: "/deploy/activate", release: 1, lost: true, error: "NotActivated" },
  { path: "/shop/deployments", release: 1, lost: false, error: "SiteChanged" },
  { path: "/shop/deployments", release: 1, lost: true, error: "CloudflareError" },
  { path: "/shop/deployments", release: 2, lost: true, error: "CloudflareError" },
])(
  "keeps a newer deployment when a reply for release $release is delayed ($path, lost=$lost)",
  async ({ path, release, lost, error }) => {
    const shop = openShop();
    const { account } = shop;
    await shop.deploy(buildOf("first"));
    await shop.deploy(buildOf("second"));
    let replaced = false;
    const earlier = openShop({
      ...account,
      async fetch(input, init) {
        const request = new Request(input, init);
        const response = await account.fetch(request);
        if (replaced || !request.url.endsWith(path)) return response;
        if (path === "/shop/deployments" && request.method !== "POST") return response;
        if ((await shop.page())?.release !== release) return response;
        replaced = true;
        await shop.deploy(buildOf("winner"));
        if (lost) throw new TypeError("Connection reset");
        return response;
      },
    });
    const target = path === "/deploy/status" ? 2 : 1;
    await expect(earlier.rollBack(target)).rejects.toMatchObject({ _tag: error });
    expect(await shop.page()).toMatchObject({ page: "winner", release: 3 });
    expect(await shop.status()).toMatchObject({ release: 3, unfinished: false });
  },
);

function interruptActivation(shop: ReturnType<typeof openShop>, when: "before" | "after") {
  const { account } = shop;
  return openShop({
    ...account,
    async fetch(input, init) {
      const request = new Request(input, init);
      if (!request.url.endsWith("/deploy/activate")) return account.fetch(request);
      if (when === "after") await account.fetch(request);
      throw new TypeError("Connection reset");
    },
  });
}

it("confirms a deployment when activation succeeded but the reply was lost", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("original"));
  const owner = interruptActivation(shop, "after");
  await expect(owner.deploy(buildOf("repair"))).resolves.toMatchObject({ release: 2 });
  expect(await shop.page()).toMatchObject({ page: "repair", release: 2 });
  expect(await shop.status()).toMatchObject({ release: 2, unfinished: false });
});

it("leaves an unconfirmed switch in place so a retry can finish activation", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("original"));
  const repair = buildOf("repair");
  await expect(interruptActivation(shop, "before").deploy(repair)).rejects.toThrow("pakshi status");
  expect(await shop.page()).toMatchObject({ page: "repair", release: 2 });
  expect(await shop.status()).toMatchObject({ release: 2, unfinished: true });
  await shop.deploy(repair);
  expect(await shop.status()).toMatchObject({ release: 2, unfinished: false });
});
