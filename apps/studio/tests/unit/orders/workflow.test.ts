import type { OrderLine, OrderStatus } from "@pakshi/staff";
import { expect, it } from "vitest";

import { nextStep, returnable, stopsReached } from "../../../src/orders/workflow.ts";

const line = (variantId: string, kind: OrderLine["kind"], quantity: number): OrderLine => ({
  variantId,
  kind,
  quantity,
  title: variantId,
  unitPrice: 800,
  discount: 0,
  discountLabel: null,
  promotion: 0,
  rateBps: 0,
  tax: 0,
  total: 800 * quantity,
});

const order = (status: OrderStatus) => ({
  status,
  returned: [{ variantId: "map", quantity: 1 }],
  terms: {
    reference: "quote",
    lines: [line("map", "physical", 3), line("audio", "access", 1), line("mug", "physical", 1)],
    delivery: { kind: "collection", label: "Clock tower" } as const,
    subtotal: 4000,
    discount: 0,
    shipping: 0,
    shippingTax: 0,
    tax: 0,
    taxMode: "inclusive" as const,
    giftCard: 0,
    stockedBy: null,
  },
});

it("offers only goods the customer still has for a return", () => {
  const left = returnable(order("partiallyReturned")).map(({ variantId, left: count }) => [
    variantId,
    count,
  ]);
  expect(left).toEqual([
    ["map", 2],
    ["mug", 1],
  ]);
});

it("offers no return before the customer has the goods", () => {
  expect(returnable(order("dispatched"))).toEqual([]);
});

it("hands a packed order over the way the customer chose", () => {
  expect(nextStep("packed", "collection")).toBe("collect");
  expect(nextStep("packed", "shipping")).toBe("dispatch");
  expect(nextStep("cancelled", "shipping")).toBeUndefined();
});

it("keeps a returned order at the end of its route", () => {
  expect(stopsReached("returned", "collection")).toBe(3);
  expect(stopsReached("partiallyReturned", "shipping")).toBe(4);
});
