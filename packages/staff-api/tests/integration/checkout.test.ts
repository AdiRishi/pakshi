import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { buyer, giftCardCode, mixedCart, shop } from "../checkout.ts";

it("lets a refund manager follow a delayed digital payment and refund it without order access", async () => {
  const { api, checkout, merchant, start, settle } = await shop(["payments.refund"]);
  const recipientId = await Effect.runPromise(checkout.customers.resolve("kim"));
  const opened = await start("audio", "private-purchase-key");
  assert(opened.status === "ready");
  const { checkoutId } = opened;
  const session = merchant.session(checkoutId);
  session.current = { ...session.current, status: "pending" };
  const pending = await api.payments("list", { status: "pending", q: "Harbour" });
  expect(pending).toMatchObject({
    items: [{ checkoutId, status: "pending", amount: 800, title: "Harbour Loop" }],
    nextCursor: null,
  });
  const waiting = await api.payments("get", { checkoutId });
  expect(waiting).toMatchObject({ status: "pending", paymentId: null, balance: { nextKey: null } });
  for (const value of [pending, waiting]) {
    const body = JSON.stringify(value);
    expect(body).not.toContain("private-purchase-key");
    expect(body).not.toContain("https://pay.example");
    expect(body).not.toContain(buyer);
  }
  await expect(api.orders("list", {})).rejects.toMatchObject({ status: 403 });
  merchant.pay(checkoutId);
  await Effect.runPromise(checkout.webhook(merchant.notice(checkoutId)));
  await settle();
  expect(await api.payments("list", { status: "pending" })).toEqual({
    items: [],
    nextCursor: null,
  });
  expect(
    await Effect.runPromise(checkout.orders.site.byCheckout({ checkoutId }, buyer)),
  ).toBeNull();
  expect(await Effect.runPromise(checkout.access.has("kim", "loop"))).toBe(true);
  const paid = await api.payments("get", { checkoutId });
  assert(paid?.balance.nextKey);
  expect(paid).toMatchObject({
    status: "paid",
    delivery: "done",
    recipientId,
    hasAccess: true,
    hasGoods: false,
    amount: 800,
    currency: "GBP",
  });
  const input = { checkoutId, amount: 800, idempotencyKey: paid.balance.nextKey };
  expect(await api.payments("refund", input)).toEqual({ status: "succeeded", refunded: 800 });
  expect((await api.payments("get", { checkoutId }))?.balance).toMatchObject({
    applying: true,
    full: true,
    nextKey: null,
  });
  await settle();
  expect(await Effect.runPromise(checkout.access.has("kim", "loop"))).toBe(false);
  expect((await api.payments("get", { checkoutId }))?.balance).toMatchObject({
    refunded: 800,
    pending: 0,
    full: true,
    applying: false,
    nextKey: null,
    attempts: [{ status: "succeeded", amount: 800, applied: true }],
  });
});

it("keeps a lost partial refund visible after sign-in, then lets staff refund the balance once", async () => {
  const { api, merchant, start, pay, settle } = await shop(["orders.read", "payments.refund"]);
  merchant.loseRefundReply = true;
  const checkoutId = await pay(await start("map", "map"));
  await settle();
  const [item] = (await api.orders("list", {})).items;
  assert(item);
  const { orderId } = item;
  const first = await api.orders("get", { orderId });
  assert(first?.balance?.nextKey);
  expect(first.terms.delivery).toMatchObject({ kind: "collection", label: "Clock tower" });
  const partial = { checkoutId, amount: 100, idempotencyKey: first.balance.nextKey };
  expect(await api.payments("refund", partial)).toEqual({ status: "pending", refunded: 0 });
  await api.signOut();
  await api.signIn({ email: "member@example.com", password: "a long enough password" });
  const outstanding = { refunded: 0, pending: 100, applying: false, full: false };
  expect((await api.orders("list", {})).items).toMatchObject([{ orderId, balance: outstanding }]);
  expect((await api.orders("get", { orderId }))?.balance).toMatchObject({
    ...outstanding,
    nextKey: null,
  });
  expect((await api.payments("list", { status: "refunding" })).items).toMatchObject([
    { checkoutId, balance: outstanding },
  ]);
  expect(await api.payments("refund", { ...partial, idempotencyKey: "duplicate" })).toEqual({
    status: "conflict",
  });
  expect(await api.payments("refund", partial)).toEqual({ status: "succeeded", refunded: 100 });
  expect(await api.payments("refund", { ...partial, idempotencyKey: "another" })).toEqual({
    status: "conflict",
  });
  await settle();
  const remaining = await api.orders("get", { orderId });
  assert(remaining?.balance?.nextKey);
  expect(remaining).toMatchObject({
    status: "placed",
    balance: { refunded: 100, pending: 0, attempts: [{ amount: 100, status: "succeeded" }] },
  });
  const last = { checkoutId, amount: 400, idempotencyKey: remaining.balance.nextKey };
  expect(await api.payments("refund", last)).toEqual({ status: "pending", refunded: 100 });
  expect(await api.payments("refund", last)).toEqual({ status: "succeeded", refunded: 500 });
  await settle();
  expect(await api.orders("get", { orderId })).toMatchObject({
    status: "cancelled",
    balance: { full: true, refunded: 500, attempts: [{ amount: 100 }, { amount: 400 }] },
  });
});

it("keeps mixed-cart access and credit after a partial refund, then restores credit once on cancellation", async () => {
  const { api, checkout, pay, settle } = await shop([
    "orders.manage",
    "payments.refund",
    "commerce.manage",
  ]);
  const checkoutId = await pay(await mixedCart(checkout, api, 300));
  await settle();
  const [item] = (await api.orders("list", {})).items;
  assert(item);
  expect(item).toMatchObject({ amount: 1000, giftCard: 300, checkoutId });
  const { orderId } = item;
  const order = await api.orders("get", { orderId });
  assert(order?.balance?.nextKey);
  expect(order.terms).toMatchObject({
    subtotal: 1300,
    giftCard: 300,
    lines: [{ kind: "physical" }, { kind: "access" }],
  });
  const payment = await api.payments("get", { checkoutId });
  assert(payment?.balance.nextKey);
  expect(payment).toMatchObject({ hasGoods: true, giftCard: 300, amount: 1000 });
  expect(JSON.stringify(payment)).not.toContain(giftCardCode);
  const request = { checkoutId, idempotencyKey: order.balance.nextKey, amount: 200 };
  await Promise.all([
    api.payments("refund", request),
    api.payments("refund", { ...request, idempotencyKey: payment.balance.nextKey }),
  ]);
  await settle();
  const partial = await api.orders("get", { orderId });
  assert(partial?.balance?.nextKey);
  expect(partial).toMatchObject({
    refunded: 200,
    status: "placed",
    giftReturned: 0,
    balance: { attempts: [{ amount: 200 }] },
  });
  expect(await Effect.runPromise(checkout.access.has("kim", "loop"))).toBe(true);
  expect(await api.commerce("overview", null)).toMatchObject({
    giftCards: [{ balance: 0 }],
    stock: [{ onHand: 4 }],
  });
  const cancelled = await api.orders("update", {
    orderId,
    revision: partial.revision,
    action: "cancel",
  });
  assert(cancelled.status === "updated" && cancelled.order.balance?.nextKey);
  expect(cancelled.order).toMatchObject({
    status: "cancelled",
    balance: { refunded: 200, full: false },
  });
  const rest = { checkoutId, idempotencyKey: cancelled.order.balance.nextKey, amount: 800 };
  expect(await api.payments("refund", rest)).toEqual({ status: "succeeded", refunded: 1000 });
  await settle();
  await api.payments("refund", rest);
  await settle();
  expect(await api.commerce("overview", null)).toMatchObject({
    giftCards: [{ balance: 300 }],
    stock: [{ onHand: 5 }],
  });
  expect(await Effect.runPromise(checkout.access.has("kim", "loop"))).toBe(false);
  expect(await api.orders("get", { orderId })).toMatchObject({
    giftReturned: 300,
    balance: { full: true, refunded: 1000, nextKey: null },
  });
});

it("reverses a gift-funded sale exactly once without claiming a cash refund", async () => {
  const { api, checkout, settle } = await shop([
    "orders.manage",
    "payments.refund",
    "commerce.manage",
  ]);
  const result = await mixedCart(checkout, api, 1500);
  assert(result.status === "paid");
  const { checkoutId } = result;
  await settle();
  const [item] = (await api.orders("list", {})).items;
  assert(item);
  expect(item).toMatchObject({ amount: 0, giftCard: 1300, balance: { full: false } });
  const payment = await api.payments("get", { checkoutId });
  assert(payment?.balance.nextKey);
  expect(payment).toMatchObject({ amount: 0, giftCard: 1300, paymentId: null });
  const refund = { checkoutId, idempotencyKey: payment.balance.nextKey, amount: 0 };
  expect(await api.payments("refund", refund)).toEqual({ status: "succeeded", refunded: 0 });
  expect((await api.orders("get", { orderId: item.orderId }))?.balance).toMatchObject({
    full: true,
    applying: true,
    nextKey: null,
  });
  await settle();
  expect(await api.payments("refund", refund)).toEqual({ status: "succeeded", refunded: 0 });
  await settle();
  expect((await api.orders("list", {})).items).toMatchObject([
    {
      status: "cancelled",
      amount: 0,
      giftCard: 1300,
      balance: { full: true, refunded: 0, applying: false },
    },
  ]);
  expect(await api.commerce("overview", null)).toMatchObject({
    giftCards: [{ balance: 1500 }],
    stock: [{ onHand: 5 }],
  });
  expect(await Effect.runPromise(checkout.access.has("kim", "loop"))).toBe(false);
});

it("retains a declined refund and offers a fresh attempt against the unspent balance", async () => {
  const { api, merchant, start, pay, settle } = await shop(["payments.refund"]);
  merchant.nextStatus = "failed";
  const checkoutId = await pay(await start("map", "map"));
  await settle();
  const payment = await api.payments("get", { checkoutId });
  assert(payment?.balance.nextKey);
  const request = { checkoutId, idempotencyKey: payment.balance.nextKey, amount: 150 };
  expect(await api.payments("refund", request)).toEqual({ status: "failed", refunded: 0 });
  expect(await api.payments("refund", request)).toEqual({ status: "failed", refunded: 0 });
  const after = await api.payments("get", { checkoutId });
  assert(after?.balance.nextKey);
  expect(after.balance.nextKey).not.toBe(request.idempotencyKey);
  expect(after.balance).toMatchObject({
    refunded: 0,
    pending: 0,
    applying: false,
    full: false,
    failed: true,
    attempts: [{ status: "failed", amount: 150 }],
  });
  const [failure] = after.balance.attempts;
  assert(failure?.refundId);
  expect(
    (await api.payments("list", { status: "failed", q: failure.refundId })).items,
  ).toMatchObject([{ checkoutId }]);
  expect((await api.payments("list", { status: "refunding" })).items).toEqual([]);
});

it("pages through pending checkouts and finds a settled charge by its payment ID", async () => {
  const { api, start, pay, settle } = await shop(["payments.refund"]);
  const [one, two] = await Promise.all([start("map", "first"), start("map", "second")]);
  assert(one.status === "ready" && two.status === "ready");
  const filters = { status: "pending", q: "printed", limit: 1 } as const;
  const first = await api.payments("list", filters);
  assert(first.nextCursor);
  const second = await api.payments("list", { ...filters, cursor: first.nextCursor });
  expect(second.nextCursor).toBeNull();
  expect([...first.items, ...second.items].map((item) => item.checkoutId).sort()).toEqual(
    [one.checkoutId, two.checkoutId].sort(),
  );
  expect(await api.payments("get", { checkoutId: "missing" })).toBeNull();
  await pay(one);
  await settle();
  const paid = await api.payments("get", { checkoutId: one.checkoutId });
  assert(paid?.paymentId);
  expect(await api.payments("list", { q: paid.paymentId })).toMatchObject({
    items: [{ checkoutId: one.checkoutId, status: "paid" }],
  });
  expect(await api.payments("list", filters)).toMatchObject({
    items: [{ checkoutId: two.checkoutId }],
    nextCursor: null,
  });
});

it("tells an operator what the merchant knows about one checkout", async () => {
  const { api, start, pay } = await shop(["payments.refund"]);
  const opened = await start("map", "map");
  assert("checkoutId" in opened);
  const { checkoutId } = opened;
  expect(await api.payments("reconcile", { checkoutId })).toEqual({
    checkoutId,
    status: "pending",
  });
  expect(await api.payments("reconcile", { checkoutId: "missing" })).toEqual({ status: "missing" });
  await pay(await start("map", "map"));
  expect(await api.payments("reconcile", { checkoutId })).toMatchObject({ status: "paid" });
});

it("needs the refund permission to reconcile", async () => {
  const { api } = await shop(["orders.read"]);
  await expect(api.payments("reconcile", { checkoutId: "any" })).rejects.toThrow(Error);
});

it("shows a sale that could not be completed on its order, not only on its payment", async () => {
  const { api, start, pay, settle } = await shop(["orders.read", "payments.refund"]);
  const checkoutId = await pay(await start("map", "map"));
  await settle();
  const [item] = (await api.orders("list", {})).items;
  assert(item);
  expect(await api.orders("get", { orderId: item.orderId })).toMatchObject({ delivery: "done" });
  await env.DB.exec("UPDATE payments_checkouts SET failed_job = 'job-1'");
  expect(await api.orders("get", { orderId: item.orderId })).toMatchObject({ delivery: "failed" });
  expect(await api.payments("get", { checkoutId })).toMatchObject({ delivery: "failed" });
});
