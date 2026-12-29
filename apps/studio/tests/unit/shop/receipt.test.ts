import { expect, it } from "vitest";

import { linesOf } from "../../../src/shop/stock/receipt.ts";

const waiting = [
  { item: "mug", remaining: 12 },
  { item: "bowl", remaining: 4 },
];

it("leaves what nobody mentions on its way until they say that nothing else is coming", () => {
  const receipt = { mug: { received: 10, damaged: 1 } };
  expect(linesOf(waiting, receipt, false)).toEqual([
    { item: "mug", received: 10, damaged: 1, missing: 0 },
  ]);
  expect(linesOf(waiting, receipt, true)).toEqual([
    { item: "mug", received: 10, damaged: 1, missing: 1 },
    { item: "bowl", received: 0, damaged: 0, missing: 4 },
  ]);
});
