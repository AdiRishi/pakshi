import { expect, it } from "vitest";

import { withWhatComes } from "../../src/index.ts";

it("lets whoever counts stock see the products that they count, and no more of them", () => {
  const site = { collections: {}, shop: { deliverTo: ["GB"], fields: {} } };
  expect(withWhatComes(site, ["stock.edit"]).toSorted()).toEqual(["products.read", "stock.edit"]);
});
