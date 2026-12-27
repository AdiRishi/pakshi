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

it.each(["switch", "activation", "status"])(
  "keeps the newer deployment active when the earlier rollback waits for the %s reply",
  async (waiting) => {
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
        if (replaced) return response;
        const delayed =
          waiting === "switch"
            ? request.method === "POST" &&
              request.url.endsWith("/shop/deployments") &&
              (await shop.page())?.release === 1
            : request.url.endsWith(
                waiting === "activation" ? "/deploy/activate" : "/deploy/status",
              );
        if (delayed) {
          replaced = true;
          await shop.deploy(buildOf("winner"));
          if (waiting === "activation") throw new TypeError("Connection reset");
        }
        return response;
      },
    });
    await expect(earlier.rollBack(waiting === "status" ? 2 : 1)).rejects.toMatchObject({
      _tag: waiting === "activation" ? "NotActivated" : "SiteChanged",
    });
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
