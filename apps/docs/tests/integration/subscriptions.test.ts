import { expect, it } from "vitest";

import { join, member } from "../../src/membership";
import { local } from "../local";

it("keeps the papers open during the grace period after a declined monthly renewal", async () => {
  const reader = await local.visitor({ email: "jo@example.com" });
  const canRead = () => reader.run(() => member());
  const sale = await reader.run(() => join());
  expect.assert(sale.ok && sale.go);
  expect(await canRead()).toBe(false);
  await local.pay(sale.go);
  expect(await canRead()).toBe(true);
  local.declineRenewals();
  await local.advance("36 days");
  expect(await canRead()).toBe(true);
  await local.advance("2 days");
  expect(await canRead()).toBe(false);
});
