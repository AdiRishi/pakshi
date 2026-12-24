import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { buyer, shop } from "../checkout.ts";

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
