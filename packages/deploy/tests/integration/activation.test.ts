import { expect, it } from "vitest";

import { buildOf, openShop } from "../shop.ts";

it("reports a refused activation and lets a compatible build replace the pages already serving visitors", async () => {
  const shop = openShop();
  const { account } = shop;
  const build = (page: string) => buildOf(page, { secrets: ["CRM_KEY"] });
  await shop.setSecret("CRM_KEY", "original", ["CRM_KEY"]);
  await shop.deploy(build("strict"));
  await shop.deploy(build("shared"));
  await shop.setSecret("CRM_KEY", "rotated", ["CRM_KEY"]);

  const refused = "Two tickets share a code. Give them distinct codes by ID.";
  const owner = openShop({
    ...account,
    async fetch(input, init) {
      const request = new Request(input, init);
      if (request.url.endsWith("/deploy/activate") && (await shop.page())?.release === 1)
        return Response.json({ refused }, { status: 422 });
      return account.fetch(request);
    },
  });
  const refusal = {
    _tag: "NotActivated",
    release: 1,
    message: expect.stringContaining(refused),
  };
  await expect(owner.rollBack(1)).rejects.toThrow("pakshi rollback");
  expect(await shop.status()).toMatchObject({ release: 1, unfinished: true });
  expect(await shop.page()).toMatchObject({ page: "strict", secrets: { CRM_KEY: "rotated" } });
  await expect(owner.rollBack(1)).rejects.toMatchObject(refusal);
  await expect(owner.deploy(build("strict"))).rejects.toMatchObject(refusal);
  await owner.deploy(build("shared"));
  expect(await shop.page()).toMatchObject({ page: "shared", secrets: { CRM_KEY: "rotated" } });
  expect(await shop.status()).toMatchObject({ release: 3, unfinished: false });
});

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

it.each([true, false])(
  "resumes an interrupted repair after checking whether activation succeeded (%s)",
  async (applied) => {
    const shop = openShop();
    const { account } = shop;
    await shop.deploy(buildOf("original"));
    const repair = buildOf("repair");
    const interrupted = openShop({
      ...account,
      async fetch(input, init) {
        const request = new Request(input, init);
        if (request.url.endsWith("/deploy/activate")) {
          if (applied) await account.fetch(request);
          throw new TypeError("Connection reset");
        }
        return account.fetch(request);
      },
    });
    await expect(interrupted.deploy(repair)).rejects.toThrow("pakshi status");
    expect(await shop.status()).toMatchObject({ release: 2, unfinished: !applied });
    await shop.deploy(repair);
    expect(await shop.status()).toMatchObject({ release: 2, unfinished: false });
    expect(await shop.page()).toMatchObject({ page: "repair", release: 2 });
  },
);
