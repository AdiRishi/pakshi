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
