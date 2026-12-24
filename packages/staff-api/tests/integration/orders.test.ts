import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { shop } from "../checkout.ts";

/** A sold map, waiting to be packed. */
async function placed(permissions: string[]) {
  const site = await shop(permissions);
  await site.pay(await site.start("map", "map"));
  await site.settle();
  const [order] = (await Effect.runPromise(site.checkout.orders.staff.list())).items;
  assert(order);
  return { ...site, orderId: order.orderId };
}

it("lets a manager find an order and issue a private link that replaces the last one", async () => {
  const { api, checkout, orderId } = await placed(["orders.manage"]);
  expect(await api.orders("list", { q: "PRINTED", status: "placed" })).toMatchObject({
    items: [{ orderId, title: "Printed map" }],
  });
  const missing = { orderId: "ord_0123456789abcdef0123456789abcdef" };
  expect(await api.orders("get", missing)).toBeNull();
  expect(await api.orders("issueLink", missing)).toBeNull();
  const issue = async () => {
    const link = await api.orders("issueLink", { orderId });
    assert(link);
    expect(link).not.toHaveProperty("token");
    const url = new URL(link.url);
    expect(url.origin + url.pathname + url.search).toBe("https://walks.example/order");
    const params = new URLSearchParams(url.hash.slice(1));
    expect([...params.keys()]).toEqual(["order", "token"]);
    const token = params.get("token");
    assert(token);
    return () => Effect.runPromise(checkout.orders.site.get({ orderId, token }, null));
  };
  const readFirst = await issue();
  expect(await readFirst()).toMatchObject({ orderId, status: "placed" });
  const readNext = await issue();
  expect(await readFirst()).toBeNull();
  expect(await readNext()).toMatchObject({ orderId });
});

it("allows read-only access without permitting order changes, new links or returns to stock", async () => {
  const { api, orderId } = await placed(["orders.read"]);
  expect((await api.orders("list", {})).items).toMatchObject([{ orderId }]);
  const order = await api.orders("get", { orderId });
  assert(order);
  const { revision } = order;
  for (const refused of [
    api.orders("update", { orderId, revision, action: "cancel" }),
    api.orders("issueLink", { orderId }),
    api.orders("restock", { orderId }),
  ])
    await expect(refused).rejects.toMatchObject({ status: 403 });
});

it("keeps payments and refunds away from a member who only manages orders", async () => {
  const { api, start, pay } = await shop(["orders.manage"]);
  const checkoutId = await pay(await start("map", "map"));
  const refund = { checkoutId, amount: 500, idempotencyKey: "cancel" };
  await expect(api.payments("list", {})).rejects.toMatchObject({ status: 403 });
  await expect(api.payments("get", { checkoutId })).rejects.toMatchObject({ status: 403 });
  await expect(api.payments("refund", refund)).rejects.toMatchObject({ status: 403 });
  await expect(api.payments("reconcile", { checkoutId })).rejects.toMatchObject({ status: 403 });
});

it("refunds through Payments and applies verified totals to the order without double counting", async () => {
  const { api, start, pay, settle } = await shop(["payments.refund", "orders.read"]);
  const checkoutId = await pay(await start("map", "map"));
  await settle();
  const payment = await api.payments("get", { checkoutId });
  assert(payment?.balance.nextKey);
  const partial = { checkoutId, amount: 200, idempotencyKey: payment.balance.nextKey };
  expect(await api.payments("refund", { ...partial, idempotencyKey: "unreviewed" })).toEqual({
    status: "conflict",
  });
  const result = await api.payments("refund", partial);
  expect(result).toEqual({ status: "succeeded", refunded: 200 });
  expect(await api.payments("refund", partial)).toEqual(result);
  expect(await api.payments("refund", { ...partial, amount: 250 })).toEqual({ status: "conflict" });
  await settle();
  const updated = await api.payments("get", { checkoutId });
  assert(updated?.balance.nextKey);
  const balance = { checkoutId, idempotencyKey: updated.balance.nextKey };
  expect(await api.payments("refund", { ...balance, amount: 500 })).toEqual({ status: "excess" });
  expect((await api.orders("list", {})).items).toMatchObject([
    { checkoutId, refunded: 200, status: "placed" },
  ]);
  expect(await api.payments("refund", { ...balance, amount: 300 })).toEqual({
    status: "succeeded",
    refunded: 500,
  });
  await settle();
  expect((await api.orders("list", {})).items).toMatchObject([
    { checkoutId, refunded: 500, status: "cancelled" },
  ]);
});
