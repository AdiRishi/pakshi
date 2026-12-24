import { expect, it } from "vitest";

import { shop } from "../checkout.ts";
import { operator, staff, standalone } from "../studio.ts";

const member = (...grants: string[]) => ({
  ...operator,
  "X-Pakshi-Staff": "member",
  "X-Pakshi-Permissions": JSON.stringify(grants),
});

const refund = (headers: HeadersInit, checkoutId: string) =>
  new Request("https://staff/api/payments/refund", {
    method: "POST",
    headers,
    body: JSON.stringify({ checkoutId, amount: 500, idempotencyKey: "return" }),
  });

it("lets a member do what their permissions open and nothing else", async () => {
  const { api, sell } = await shop(["orders.read", "payments.refund"]);
  const checkoutId = await sell();
  const [order] = (await api.orders("list", {})).items;
  expect(order).toMatchObject({ checkoutId, status: "placed" });
  const orderId = order?.orderId ?? "";
  await expect(api.orders("issueLink", { orderId })).rejects.toMatchObject({ status: 403 });
  await expect(api.commerce("overview", null)).rejects.toMatchObject({ status: 403 });

  const idempotencyKey = (await api.payments("get", { checkoutId }))?.balance.nextKey ?? "";
  expect(await api.payments("refund", { checkoutId, amount: 200, idempotencyKey })).toEqual({
    status: "succeeded",
    refunded: 200,
  });
});

it("lets a member who can only view payments look one up, but not refund it", async () => {
  const { api, sell } = await shop(["payments.read"]);
  const checkoutId = await sell();
  expect((await api.payments("list", {})).items).toMatchObject([{ checkoutId, status: "paid" }]);
  const idempotencyKey = (await api.payments("get", { checkoutId }))?.balance.nextKey ?? "";
  await expect(
    api.payments("refund", { checkoutId, amount: 200, idempotencyKey }),
  ).rejects.toMatchObject({ status: 403 });
});

it("does not accept managed staff headers on a standalone deployment credential", async () => {
  const { operations, sell } = await shop([]);
  const checkoutId = await sell();
  const refused = await staff(
    operations,
    standalone,
  )(refund(member("payments.refund"), checkoutId));
  expect(refused.status).toBe(400);
  expect(await refused.text()).toContain("Sign in to Studio");
});

it("trusts a managed member's grants only with the host's credential", async () => {
  const { operations, sell } = await shop([]);
  const checkoutId = await sell();
  const send = staff(operations);
  const allowed = member("payments.refund");
  const forged = { ...allowed, Authorization: "Bearer wrong" };
  expect((await send(refund(forged, checkoutId))).status).toBe(401);
  expect((await send(refund(member("orders.manage"), checkoutId))).status).toBe(403);
  const reached = await send(refund(allowed, checkoutId));
  expect(reached.status).toBe(200);
  expect(reached.headers.get("Cache-Control")).toBe("no-store");
});
