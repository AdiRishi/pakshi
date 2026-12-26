import { expect, it } from "vitest";

import { permissionToSee, withWhatComes } from "../../src/index.ts";

it("lets whoever counts stock see the products that they count, and no more of them", () => {
  const site = { collections: {}, shop: { deliverTo: ["GB"], fields: {} } };
  expect(withWhatComes(site, ["stock.edit"]).toSorted()).toEqual(["products.read", "stock.edit"]);
});

it("asks for a permission that somebody can have, also for products and for what Studio hides", () => {
  const letters = { made: "records", staff: "hidden", fields: {} } as const;
  const site = { collections: { letters }, shop: { deliverTo: ["GB"], fields: {} } };
  expect(permissionToSee(site, "shop/products")).toBe("products.read");
  expect(permissionToSee(site, "letters")).toBe("staff.edit");
  expect(permissionToSee(site, "gone")).toBe("staff.edit");
});
