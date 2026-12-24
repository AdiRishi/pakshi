import type { CommerceOverview } from "@pakshi/staff";
import { expect, it } from "vitest";

import { newGiftCode, newId, productState, regionsOf } from "../../../src/store/catalogue.ts";

const uk = { market: "uk", currency: "GBP" };
const revision = "7f0c0a52-6f0e-4a53-9a0e-0c1c7f1f8a11";

const shop: CommerceOverview = {
  products: [{ id: "map", title: "Map", description: "", active: true, revision }],
  variants: [
    {
      id: "folded",
      productId: "map",
      title: "Folded",
      fulfilment: { kind: "physical" },
      taxClass: "zero",
      active: true,
      revision,
    },
  ],
  prices: [{ ...uk, variantId: "folded", amount: 850, active: true, revision }],
  taxes: [
    { ...uk, country: "GB", mode: "inclusive", rates: { zero: 0 }, taxShipping: false, revision },
  ],
  shipping: [],
  discounts: [],
  stock: [{ variantId: "folded", onHand: 2, held: 0, available: 2, revision }],
  giftCards: [],
};

it("puts a stocked, priced and taxed product on sale", () => {
  expect(productState(shop, "map", uk)).toBe("onSale");
});

it.each([
  ["soldOut", { stock: [{ variantId: "folded", onHand: 2, held: 2, available: 0, revision }] }],
  ["soldOut", { stock: [] }],
  ["untaxed", { taxes: [] }],
  ["untaxed", { taxes: shop.taxes.map((tax) => ({ ...tax, rates: { standard: 2000 } })) }],
  ["unpriced", { prices: [] }],
  ["hidden", { products: shop.products.map((product) => ({ ...product, active: false })) }],
] as const)("reports %s when something stops the sale", (state, change) => {
  expect(productState({ ...shop, ...change }, "map", uk)).toBe(state);
});

it("lists a region that has prices but no tax rule yet", () => {
  expect(regionsOf({ ...shop, taxes: [] })).toEqual([{ ...uk, tax: undefined, shipping: [] }]);
});

it.each([
  ["Café mug", "cafe-mug"],
  ["Map", "map-2"],
])("gives %j the unused ID %j", (title, id) => {
  expect(newId(title, shop.products)).toBe(id);
});

it("makes a gift code long enough for the store to accept", () => {
  expect(newGiftCode()).toMatch(/^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){3}$/);
});
