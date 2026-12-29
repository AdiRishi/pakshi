import { expect, it } from "vitest";

import { toInspect } from "../../../src/shop/orders/returns/options.ts";

it("limits a buyer return to the unit this parcel fulfilled, even when the buyer has two", () => {
  const line = { id: "coat", withBuyer: 2 };
  const order = { lines: [line] };
  const item = { line: line.id, quantity: 2, returned: 0, returnable: 1, unfit: 0 };
  expect(toInspect(order, { things: [item] }, true)).toEqual([{ line, quantity: 1, unfit: 0 }]);
  expect(toInspect(order, { things: [{ ...item, returned: 1, returnable: 0 }] }, true)).toEqual([]);
});

it("inspects both units of a parcel the carrier brought back", () => {
  const line = { id: "coat", withBuyer: 0 };
  const item = { line: line.id, quantity: 2, returned: 0, returnable: 0, unfit: 1 };
  expect(toInspect({ lines: [line] }, { things: [item] }, false)).toEqual([
    { line, quantity: 2, unfit: 1 },
  ]);
});
