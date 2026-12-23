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

it("returns null for missing orders and issues a link that lets a guest read the order", async () => {
  const { orders, orderId } = await placeOrder();
  const api = await studio({ orders }, ["orders.manage"]);
  const missing = { orderId: "ord_0123456789abcdef0123456789abcdef" };
  expect(await api.orders.get(missing)).toBeNull();
  expect(await api.orders.issueLink(missing)).toBeNull();
  expect(
    await api.orders.update({ ...missing, revision: crypto.randomUUID(), action: "pack" }),
  ).toEqual({ status: "missing" });
  const link = await api.orders.issueLink({ orderId });
  assert(link);
  const detail = await Effect.runPromise(orders.site.get({ orderId, token: link.token }, null));
  expect(detail).toMatchObject({ orderId, status: "placed" });
  expect(detail).not.toHaveProperty("buyer");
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
  const partial = { checkoutId, amount: 200, idempotencyKey: "partial" };
  const result = await api.payments.refund(partial);
  expect(result).toEqual({ status: "succeeded", refunded: 200 });
  expect(await api.payments.refund(partial)).toEqual(result);
  expect(await api.payments.refund({ ...partial, amount: 300 })).toEqual({ status: "conflict" });
  expect(
    await api.payments.refund({ checkoutId, amount: 800, idempotencyKey: "too-much" }),
  ).toEqual({ status: "excess" });
  await Effect.runPromise(payments.drain());
  expect((await api.orders.list()).items).toMatchObject([
    { checkoutId, refunded: 200, status: "placed" },
  ]);
  expect(await api.payments.refund({ checkoutId, amount: 600, idempotencyKey: "balance" })).toEqual(
    { status: "succeeded", refunded: 800 },
  );
  await Effect.runPromise(payments.drain());
  expect((await api.orders.list()).items).toMatchObject([
    { checkoutId, refunded: 800, status: "cancelled" },
  ]);
});
