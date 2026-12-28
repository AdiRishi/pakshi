import { expect, it } from "vitest";

import { openShop } from "../site.ts";

it("keeps the latest pickup instructions when another staff member saves an older copy", async () => {
  const shop = await openShop();
  const site = {
    id: "leeds",
    name: "Leeds",
    address: {
      name: "Mill",
      phone: "",
      line1: "1 Mill Street",
      line2: "",
      city: "Leeds",
      region: "",
      postcode: "ls11aa",
      country: "GB",
    },
    active: true,
    pickup: true,
    instructions: "Ring the bell",
    revision: 0,
  };
  await expect(shop.staff("stock.save_location", { ...site, address: null })).rejects.toMatchObject(
    { code: "invalid" },
  );
  const saved = await shop.staff("stock.save_location", site);
  await shop.staff("stock.save_location", { ...saved, instructions: "Use the side door" });
  await expect(
    shop.staff("stock.save_location", { ...saved, pickup: false }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("stock.locations", {})).toMatchObject([
    { id: "main", active: true, pickup: false },
    {
      id: "leeds",
      address: { postcode: "LS1 1AA" },
      pickup: true,
      instructions: "Use the side door",
      revision: 2,
    },
  ]);
});
