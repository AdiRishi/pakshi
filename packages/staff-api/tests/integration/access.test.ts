import { makeCommerce } from "@pakshi/commerce-runtime";
import type { Permission, StaffPayment } from "@pakshi/staff";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { paidOrder, placeOrder } from "../order.ts";
import { operator, staff, standalone, studio } from "../studio.ts";

function member(...grants: Permission[]) {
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

async function shop() {
  const { orders, payments, checkoutId } = await paidOrder();
  const commerce = makeCommerce({ db: env.DB });
  await Effect.runPromise(commerce.initialize());
  return { services: { commerce, orders, payments }, checkoutId };
}

it("keeps shop data and refund authority away from inbox and team managers", async () => {
  const { services, checkoutId } = await shop();
  const api = await studio(services, ["inbox.read", "team.manage"]);
  await expect(api.commerce.overview()).rejects.toMatchObject({ status: 403 });
  await expect(api.orders.list()).rejects.toMatchObject({ status: 403 });
  await expect(api.payments.list()).rejects.toMatchObject({ status: 403 });
  await expect(api.payments.get({ checkoutId })).rejects.toMatchObject({ status: 403 });
  await expect(
    api.payments.refund({ checkoutId, amount: 100, idempotencyKey: "return" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    api.invite({ email: "another@example.com", permissions: ["payments.refund"] }),
  ).rejects.toMatchObject({ status: 403 });
});

it("reports a missing service to an authorised member without requiring other modules", async () => {
  const api = await studio({});
  await expect(api.commerce.overview()).rejects.toMatchObject({ status: 404 });
  await expect(api.orders.list()).rejects.toMatchObject({ status: 404 });
  await expect(api.payments.list()).rejects.toMatchObject({ status: 404 });
  await expect(api.payments.get({ checkoutId: "checkout" })).rejects.toMatchObject({ status: 404 });
  await expect(
    api.payments.refund({ checkoutId: "checkout", amount: 100, idempotencyKey: "refund" }),
  ).rejects.toMatchObject({ status: 404 });
});

it("does not accept managed staff headers on a standalone deployment credential", async () => {
  const { services, checkoutId } = await shop();
  const send = staff(services, standalone);
  const refund = JSON.stringify({ checkoutId, idempotencyKey: "refund", amount: 800 });
  for (const headers of [operator, member("commerce.manage", "orders.manage", "payments.refund")]) {
    expect((await send(request("commerce", headers))).status).toBe(403);
    expect((await send(request("orders/list", headers, "{}"))).status).toBe(403);
    expect((await send(request("payments/list", headers, "{}"))).status).toBe(403);
    expect(
      (await send(request("payments/get", headers, JSON.stringify({ checkoutId })))).status,
    ).toBe(403);
    expect((await send(request("payments/refund", headers, refund))).status).toBe(403);
  }
});

it("requires verified member grants at the managed Runtime and keeps order details out of caches", async () => {
  const { orders, orderId } = await placeOrder();
  const send = staff({ orders, orderUrl: "https://walks.example.com/orders" });
  const get = (headers: HeadersInit) =>
    send(request("orders/get", headers, JSON.stringify({ orderId })));
  const reader = member("orders.read");
  expect((await get({ ...reader, Authorization: "Bearer wrong" })).status).toBe(401);
  for (const headers of [
    operator,
    { ...reader, "X-Pakshi-Staff": "operator" },
    { ...reader, "X-Pakshi-Staff": "operator:admin" },
    { ...reader, "X-Pakshi-Permissions": '["orders.read","orders.read"]' },
    { ...member("inbox.read"), "X-Pakshi-Owner": "1" },
    member("payments.refund"),
    member("commerce.manage"),
  ]) {
    const denied = await get(headers);
    expect(denied.status).toBe(403);
    expect(await denied.text()).not.toContain("Robin Cooper");
  }
  const detail = await get(reader);
  expect(detail.headers.get("Cache-Control")).toBe("no-store");
  expect(await detail.json()).toMatchObject({
    orderId,
    terms: { delivery: { address: { name: "Robin Cooper" } } },
  });
  const redirect = JSON.stringify({ orderId, orderUrl: "https://other.example/orders" });
  expect((await send(request("orders/issue-link", member("orders.manage"), redirect))).status).toBe(
    400,
  );
  const link = await send(
    request("orders/issue-link", member("orders.manage"), JSON.stringify({ orderId })),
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
    ["orders/list", "{"],
    ["orders/list", '{"limit":101}'],
    ["orders/list", '{"q":"private","buyer":"guest"}'],
    ["orders/list?status=placed", "{}"],
    ["orders/get", '{"orderId":"invalid"}'],
    ["payments/list", '{"limit":101}'],
    ["payments/list", '{"status":"approved"}'],
    ["payments/get", JSON.stringify({ checkoutId, buyer: "private" })],
    ["payments/refund", JSON.stringify({ ...refund, amount: -1 })],
    ["payments/refund", JSON.stringify({ ...refund, amount: 1.5 })],
    ["payments/refund", JSON.stringify({ ...refund, refunded: 800 })],
  ] as const) {
    const rejected = await send(request(path, headers, body));
    expect(rejected.status).toBe(400);
    expect(await rejected.text()).not.toContain("private");
  }
  const review = await send(
    request("payments/get", member("payments.refund"), JSON.stringify({ checkoutId })),
  );
  expect(review.headers.get("Cache-Control")).toBe("no-store");
  const { balance } = await review.json<StaffPayment>();
  const approved = await send(
    request(
      "payments/refund",
      member("payments.refund"),
      JSON.stringify({ ...refund, amount: 100, idempotencyKey: balance.nextKey }),
    ),
  );
  expect(await approved.json()).toEqual({ status: "succeeded", refunded: 100 });
});
