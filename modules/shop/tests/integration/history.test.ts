import { assert, expect, it } from "vitest";

import { mira } from "../site.ts";
import { twoParcels } from "../split-order.ts";

it("requires access to people, payments and orders to read customer history", async () => {
  const { shop, show } = await twoParcels();
  const person = (await show()).personId;
  assert.isNotNull(person);
  await expect(
    shop.staff(
      "orders.of_people",
      { people: [person] },
      { staff: { ...mira, permissions: ["orders.read"] } },
    ),
  ).rejects.toMatchObject({ code: "not_allowed" });
  for (const permissions of [
    ["orders.read", "people.read"],
    ["orders.read", "payments.read"],
    ["people.read", "payments.read"],
  ] as const) {
    await expect(
      shop.staff("orders.history", { person }, { staff: { ...mira, permissions } }),
    ).rejects.toMatchObject({ code: "not_allowed" });
  }
});

it("keeps both receipts without a customer link after erasure", async () => {
  const { shop, show, id, deposit, balance } = await twoParcels();
  const person = (await show()).personId;
  assert.isNotNull(person);
  await shop.erase(person);
  expect(await shop.staff("orders.history", { person })).toEqual({
    totals: [],
    orders: [],
    hasMore: false,
  });
  for (const payment of [deposit, balance]) {
    expect(await shop.staff("money.payment", { id: payment })).toMatchObject({
      order: id,
      accountId: null,
      buyer: { email: null, name: null },
    });
  }
});
