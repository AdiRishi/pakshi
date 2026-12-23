import type { RefundInput, RefundResult } from "@pakshi/payments-runtime";
import type { StaffClient } from "@pakshi/staff";
import * as Effect from "effect/Effect";
import { assert, expect, expectTypeOf, it } from "vitest";

import { paidOrder, placeOrder } from "../order.ts";
import { studio } from "../studio.ts";

it("lets a manager search and update an order with its reviewed revision", async () => {
  const { orders, orderId } = await placeOrder();
  const api = await studio({ orders }, ["orders.manage"]);
  const query = { q: "Cooper", status: "placed", limit: 10 } as const;
  expect(await api.orders.list(query)).toMatchObject({
    items: [{ orderId, delivery: "shipping", amount: 800 }],
    nextCursor: null,
  });
  const order = await api.orders.get({ orderId });
  assert(order);
  expect(order.terms.delivery).toMatchObject({ address: { name: "Robin Cooper" } });
  const edit = { orderId, revision: order.revision };
  expect(await api.orders.update({ ...edit, action: "dispatch" })).toEqual({ status: "invalid" });
  const packed = await api.orders.update({ ...edit, action: "pack" });
  assert(packed.status === "updated");
  expect(packed.order.status).toBe("packed");
  expect(await api.orders.update({ ...edit, action: "pack" })).toEqual(packed);
  expect(await api.orders.update({ ...edit, action: "cancel" })).toEqual({ status: "conflict" });
  expect(await api.orders.list(query)).toEqual({ items: [], nextCursor: null });
  await expect(
    api.payments.refund({
      checkoutId: order.checkoutId,
      amount: 800,
      idempotencyKey: "cancel",
    }),
  ).rejects.toMatchObject({ status: 403 });
});

it("issues a private guest link for the configured order page and replaces an older link", async () => {
  const { orders, orderId } = await placeOrder();
  const orderUrl = "https://walks.example.com/shop/my-order";
  const api = await studio({ orders, orderUrl }, ["orders.manage"]);
  const missing = { orderId: "ord_0123456789abcdef0123456789abcdef" };
  expect(await api.orders.get(missing)).toBeNull();
  expect(await api.orders.issueLink(missing)).toBeNull();
  expect(
    await api.orders.update({ ...missing, revision: crypto.randomUUID(), action: "pack" }),
  ).toEqual({ status: "missing" });
  expect((await api.orders.get({ orderId }))?.linkAvailable).toBe(true);
  const issue = async () => {
    const link = await api.orders.issueLink({ orderId });
    assert(link);
    expect(link).not.toHaveProperty("token");
    const url = new URL(link.url);
    expect(url.origin + url.pathname).toBe(orderUrl);
    expect(url.search).toBe("");
    const params = new URLSearchParams(url.hash.slice(1));
    expect([...params.keys()]).toEqual(["order", "token"]);
    expect(params.get("order")).toBe(orderId);
    const token = params.get("token");
    assert(token);
    return () => Effect.runPromise(orders.site.get({ orderId, token }, null));
  };
  const readFirst = await issue();
  const detail = await readFirst();
  expect(detail).toMatchObject({ orderId, status: "placed" });
  expect(detail).not.toHaveProperty("buyer");
  const readNext = await issue();
  expect(await readFirst()).toBeNull();
  expect(await readNext()).toEqual(detail);
});

it("keeps existing links valid when the host has no order page", async () => {
  const { orders, orderId } = await placeOrder();
  const link = await Effect.runPromise(orders.staff.issueLink({ orderId }));
  assert(link);
  const api = await studio({ orders }, ["orders.manage"]);
  expect((await api.orders.get({ orderId }))?.linkAvailable).toBe(false);
  await expect(api.orders.issueLink({ orderId })).rejects.toMatchObject({ status: 404 });
  expect(await Effect.runPromise(orders.site.get(link, null))).toMatchObject({ orderId });
});

it("allows read-only access without permitting order changes, new links or refunds", async () => {
  const { orders, orderId } = await placeOrder();
  const api = await studio({ orders }, ["orders.read"]);
  expect((await api.orders.list()).items).toMatchObject([{ orderId }]);
  const order = await api.orders.get({ orderId });
  assert(order);
  await expect(
    api.orders.update({ orderId, revision: order.revision, action: "cancel" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(api.orders.issueLink({ orderId })).rejects.toMatchObject({ status: 403 });
  await expect(api.payments.list()).rejects.toMatchObject({ status: 403 });
  await expect(api.payments.get({ checkoutId: order.checkoutId })).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    api.payments.refund({
      checkoutId: order.checkoutId,
      idempotencyKey: "return",
      amount: 100,
    }),
  ).rejects.toMatchObject({ status: 403 });
});

it("refunds through Payments and applies verified totals to the order without double counting", async () => {
  expectTypeOf<StaffClient["payments"]["refund"]>().toEqualTypeOf<
    (input: RefundInput) => Promise<RefundResult>
  >();
  const { orders, payments, checkoutId } = await paidOrder();
  const api = await studio({ orders, payments }, ["payments.refund", "orders.read"]);
  const payment = await api.payments.get({ checkoutId });
  assert(payment?.balance.nextKey);
  const partial = { checkoutId, amount: 200, idempotencyKey: payment.balance.nextKey };
  expect(await api.payments.refund({ ...partial, idempotencyKey: "unreviewed" })).toEqual({
    status: "conflict",
  });
  const result = await api.payments.refund(partial);
  expect(result).toEqual({ status: "succeeded", refunded: 200 });
  expect(await api.payments.refund(partial)).toEqual(result);
  expect(await api.payments.refund({ ...partial, amount: 300 })).toEqual({ status: "conflict" });
  await Effect.runPromise(payments.drain());
  const updated = await api.payments.get({ checkoutId });
  assert(updated?.balance.nextKey);
  const balance = { checkoutId, idempotencyKey: updated.balance.nextKey };
  expect(await api.payments.refund({ ...balance, amount: 800 })).toEqual({ status: "excess" });
  expect((await api.orders.list()).items).toMatchObject([
    { checkoutId, refunded: 200, status: "placed" },
  ]);
  expect(await api.payments.refund({ ...balance, amount: 600 })).toEqual({
    status: "succeeded",
    refunded: 800,
  });
  await Effect.runPromise(payments.drain());
  expect((await api.orders.list()).items).toMatchObject([
    { checkoutId, refunded: 800, status: "cancelled" },
  ]);
});
