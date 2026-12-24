import type { StaffPayment } from "@pakshi/staff";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { shop as openShop } from "../checkout.ts";
import { operator, staff, standalone, studio } from "../studio.ts";

function member(...grants: string[]) {
  return {
    ...operator,
    "X-Pakshi-Staff": "member",
    "X-Pakshi-Permissions": JSON.stringify(grants),
  };
}

function request(path: string, headers: HeadersInit, body?: string) {
  return new Request("https://staff/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body ?? null,
  });
}

async function shop(permissions: string[] = []) {
  const { api, checkout, services, start, pay, settle } = await openShop(permissions);
  const checkoutId = await pay(await start("map", "map"));
  await settle();
  const [order] = (await Effect.runPromise(checkout.orders.staff.list())).items;
  assert(order);
  return { api, services, checkoutId, orderId: order.orderId };
}

it("keeps shop data and refund authority away from other members and team managers", async () => {
  const { api, checkoutId } = await shop(["notes.read", "team.manage"]);
  await expect(api.commerce.overview()).rejects.toMatchObject({ status: 403 });
  await expect(api.orders("list", {})).rejects.toMatchObject({ status: 403 });
  await expect(api.payments("list", {})).rejects.toMatchObject({ status: 403 });
  await expect(api.payments("get", { checkoutId })).rejects.toMatchObject({ status: 403 });
  await expect(
    api.payments("refund", { checkoutId, amount: 100, idempotencyKey: "return" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    api.invite({ email: "another@example.com", permissions: ["payments.refund"] }),
  ).rejects.toMatchObject({ status: 403 });
});

it("reports a missing service to an authorised member without requiring other modules", async () => {
  const api = await studio({});
  await expect(api.commerce.overview()).rejects.toMatchObject({ status: 404 });
  await expect(api.orders("list", {})).rejects.toMatchObject({ status: 404 });
  await expect(api.payments("list", {})).rejects.toMatchObject({ status: 404 });
  await expect(api.payments("get", { checkoutId: "checkout" })).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    api.payments("refund", { checkoutId: "checkout", amount: 100, idempotencyKey: "refund" }),
  ).rejects.toMatchObject({ status: 404 });
});

it("does not accept managed staff headers on a standalone deployment credential", async () => {
  const { services, checkoutId } = await shop();
  const send = staff(services, standalone);
  const refund = JSON.stringify({ checkoutId, idempotencyKey: "refund", amount: 800 });
  const orderId = "ord_0123456789abcdef0123456789abcdef";
  const edit = { orderId, revision: crypto.randomUUID() };
  for (const headers of [operator, member("commerce.manage", "orders.manage", "payments.refund")]) {
    expect((await send(request("commerce", headers))).status).toBe(403);
    for (const [operation, input] of [
      ["payments/refund", refund],
      ["orders/update", JSON.stringify({ ...edit, action: "cancel" })],
      ["orders/issueLink", JSON.stringify({ orderId })],
      ["orders/restock", JSON.stringify({ orderId })],
    ] as const) {
      const refused = await send(request("api/" + operation, headers, input));
      expect(refused.status).toBe(400);
      expect(await refused.text()).toContain("Sign in to Studio");
    }
  }
});

it("requires verified member grants at the managed Runtime and keeps order details out of caches", async () => {
  const { services, orderId } = await shop();
  const send = staff(services);
  const get = (headers: HeadersInit) =>
    send(request("api/orders/get", headers, JSON.stringify({ orderId })));
  const reader = member("orders.read");
  expect((await get({ ...reader, Authorization: "Bearer wrong" })).status).toBe(401);
  for (const headers of [
    { ...reader, "X-Pakshi-Permissions": '["orders.read","orders.read"]' },
    member("notes.read"),
    member("payments.refund"),
    member("commerce.manage"),
  ]) {
    const denied = await get(headers);
    expect(denied.status).toBe(403);
    expect(await denied.text()).not.toContain("Clock tower");
  }
  // A deployment token reads what any module lets staff read.
  expect((await get(operator)).status).toBe(200);
  const detail = await get(reader);
  expect(detail.headers.get("Cache-Control")).toBe("no-store");
  expect(await detail.json()).toMatchObject({
    orderId,
    terms: { delivery: { label: "Clock tower" } },
  });
  const redirect = JSON.stringify({ orderId, orderUrl: "https://other.example/orders" });
  expect(
    (await send(request("api/orders/issueLink", member("orders.manage"), redirect))).status,
  ).toBe(400);
  const link = await send(
    request("api/orders/issueLink", member("orders.manage"), JSON.stringify({ orderId })),
  );
  expect(link.headers.get("Cache-Control")).toBe("no-store");
  expect(await link.json()).toMatchObject({ orderId, url: expect.any(String) });
});

it("rejects malformed JSON, invalid values and extra fields before applying changes", async () => {
  const { services, checkoutId } = await shop();
  const send = staff(services);
  const headers = member("commerce.manage", "orders.manage", "payments.refund");
  const refund = { checkoutId, idempotencyKey: "return", amount: 200 };
  const forgedVariant = {
    id: "variant",
    productId: "product",
    title: "Map",
    active: true,
    fulfilment: { kind: "physical", resource: "private" },
    revision: null,
    idempotencyKey: "variant",
  };
  for (const [path, body] of [
    ["commerce/save-variant", JSON.stringify(forgedVariant)],
    ["commerce/stock-changes", '{"variantId":"map","buyer":"guest"}'],
    ["commerce/gift-changes", '{"giftCardId":"gift","code":"private"}'],
    ["api/orders/list", "{"],
    ["api/orders/list", '{"limit":101}'],
    ["api/orders/list", '{"q":"private","buyer":"guest"}'],
    ["commerce/stock-changes?variantId=map", "{}"],
    ["api/orders/get", '{"orderId":"invalid"}'],
    ["api/payments/list", '{"limit":101}'],
    ["api/payments/list", '{"status":"approved"}'],
    ["api/payments/get", JSON.stringify({ checkoutId, buyer: "private" })],
    ["api/payments/refund", JSON.stringify({ ...refund, amount: -1 })],
    ["api/payments/refund", JSON.stringify({ ...refund, amount: 1.5 })],
    ["api/payments/refund", JSON.stringify({ ...refund, refunded: 800 })],
  ] as const) {
    const rejected = await send(request(path, headers, body));
    expect(rejected.status).toBe(400);
    expect(await rejected.text()).not.toContain("private");
  }
  const review = await send(
    request("api/payments/get", member("payments.refund"), JSON.stringify({ checkoutId })),
  );
  expect(review.headers.get("Cache-Control")).toBe("no-store");
  const { balance } = await review.json<StaffPayment>();
  const approved = await send(
    request(
      "api/payments/refund",
      member("payments.refund"),
      JSON.stringify({ ...refund, amount: 100, idempotencyKey: balance.nextKey }),
    ),
  );
  expect(await approved.json()).toEqual({ status: "succeeded", refunded: 100 });
});
