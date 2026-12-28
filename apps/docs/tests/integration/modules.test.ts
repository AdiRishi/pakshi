import { expect, it } from "vitest";

import { canDeliver } from "../../src/check";
import { local } from "../local";

it("accepts an LS1 address but keeps neighbouring LS10 outside the delivery area", async () => {
  const visitor = await local.visitor();
  expect(await visitor.run(() => canDeliver({ postcode: "ls1 2ab" }))).toBe(true);
  expect(await visitor.run(() => canDeliver({ postcode: "LS10 1AB" }))).toBe(false);
});
