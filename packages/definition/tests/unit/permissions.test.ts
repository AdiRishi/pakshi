import { expect, it } from "vitest";

import { permissionToSee, withWhatComes } from "../../src/index.ts";

const site = {
  collections: {
    letters: { made: "records", staff: "hidden", fields: {} },
    bookings: { made: "records", fields: {} },
  },
  shop: { deliverTo: ["GB"], fields: {} },
} as const;

it("adds only product read access to the stock editor role", () => {
  expect(withWhatComes(site, ["stock.edit"]).toSorted()).toEqual(["products.read", "stock.edit"]);
});

it.each([
  ["shop/products", "products.read"],
  ["bookings", "bookings.read"],
  ["letters", "staff.edit"],
  ["gone", "staff.edit"],
])("guards access to %s with %s", (collection, permission) => {
  expect(permissionToSee(site, collection)).toBe(permission);
});

it("keeps a module grant across alias changes and drops it on removal", () => {
  const register = {
    id: "school-register",
    package: "@school/register",
    options: {},
    permissions: { "school-register.attend": "Mark attendance" },
  };
  const chosen = ["school-register.attend"] as const;
  expect(withWhatComes({ ...site, modules: { classes: register } }, chosen)).toEqual(chosen);
  expect(withWhatComes({ ...site, modules: { seats: register } }, chosen)).toEqual(chosen);
  expect(withWhatComes(site, chosen)).toEqual([]);
});
