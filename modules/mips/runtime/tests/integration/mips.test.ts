import type { PaymentRequest } from "@pakshi/payment-service";
import { afterEach, expect, it, vi } from "vitest";

import { mipsProvider, type MipsSettings } from "../../src/provider.ts";

const sandbox = {
  apiOrigin: "https://api.mips.mu",
  paymentOrigin: "https://go.mips.mu",
  orderAmountUnit: "major",
  currencies: ["MUR", "EUR"],
  merchant: "walksMerchant",
  entityId: "walksEntity",
  operatorId: "walksOperator",
  operatorPassword: "fake-operator-password",
  username: "fake-user",
  password: "fake-password",
  salt: "fake-salt",
  cipherKey: "fake-key",
} satisfies MipsSettings;
const purchase: PaymentRequest = {
  checkoutId: "7d880775-df21-4dba-8256-f0d2a79db611",
  presentation: "embedded",
  amount: 1999,
  currency: "MUR",
  createdAt: Date.now(),
  expiresAt: Date.now() + 2_100_000,
  title: "Harbour Loop",
  email: "asha@walks.example",
  returnUrl: "https://walks.example/thanks",
};
const reference = "7fjk7xlr24oir13djcy2f88wh";
const order = { id_order: reference, amount: 19.99, currency: "MUR" };
const waiting = { ...order, order_status: "waiting" };
const paid = { ...order, order_status: "success" };
const zoneUrl = "https://go.mips.mu/mipsit.php?c=sample&smid=walksMerchant";
const zoneHtml =
  '<script src="https://go.mips.mu/gomips.js"></script><iframe src="https://go.mips.mu/mipsit.php?c=sample&amp;smid=walksMerchant" onload="otherCode()"></iframe>';
const terms = { id: reference, checkoutId: purchase.checkoutId, amount: 1999, currency: "MUR" };
const authentify = {
  id_merchant: "walksMerchant",
  id_entity: "walksEntity",
  id_operator: "walksOperator",
  operator_password: "fake-operator-password",
};
const notification = {
  status: "success",
  id_order: reference,
  amount: "1999",
  currency: "MUR",
  transaction_id: "8812",
  card_details: { masked_card_number: "123456xxxxxx1234" },
  token: { id_token: "sensitive" },
};

function zone(html: string) {
  return Response.json({
    original_message: "sensitive request",
    answer: { operation_status: "success", payment_zone_data: html },
  });
}

function testMerchant(settings: MipsSettings = sandbox) {
  const routes = new Map([
    ["/api/load_payment_zone", zone(zoneHtml)],
    ["/api/orders_management", Response.json({ operation_status: "success", orders: [waiting] })],
    ["/api/decrypt_imn_data", Response.json(notification)],
  ]);
  const requests: Request[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    requests.push(request);
    const { origin, pathname } = new URL(request.url);
    if (
      origin !== "https://api.mips.mu" ||
      request.method !== "POST" ||
      request.headers.get("authorization") !== "Basic " + btoa("fake-user:fake-password") ||
      request.redirect !== "manual"
    ) {
      return new Response(null, { status: 401 });
    }
    return routes.get(pathname)?.clone() ?? new Response(null, { status: 404 });
  });
  return { provider: mipsProvider(settings), routes, requests };
}
afterEach(() => vi.unstubAllGlobals());

it("submits the merchant's original order in decimal units and exposes only the approved iframe URL", async () => {
  const { provider, requests } = testMerchant();
  expect(await provider.start(purchase)).toEqual({
    ...terms,
    status: "open",
    action: { kind: "embedded", provider: "mips", url: zoneUrl },
  });
  const issue = requests.find((r) => r.url.endsWith("/load_payment_zone"));
  if (!issue) throw new Error("No mIPS payment zone request.");
  expect(await issue.json()).toEqual({
    authentify,
    order: { id_order: "7fjk7xlr24oir13djcy2f88wh", currency: "MUR", amount: 19.99 },
    iframe_behavior: { language: "EN", custom_redirection_url: "https://walks.example/thanks" },
    request_mode: "simple",
    touchpoint: "web",
  });
});

it("reconciles a lost payment-zone reply by the original reference without opening a second zone", async () => {
  const { provider, routes, requests } = testMerchant();
  routes.set("/api/load_payment_zone", new Response('{"answer":'));
  await expect(provider.start(purchase)).rejects.toThrow(/mIPS/u);
  requests.length = 0;
  expect(await provider.find(purchase)).toEqual({ ...terms, status: "pending" });
  routes.set(
    "/api/orders_management",
    Response.json({ operation_status: "success", orders: [paid] }),
  );
  expect(await provider.find(purchase)).toEqual({
    ...terms,
    status: "paid",
    paymentId: reference,
  });
  for (const r of requests) {
    expect(r.url).toBe("https://api.mips.mu/api/orders_management");
    expect(await r.json()).toEqual({ authentify, instruction: "get_order_all_data", order });
  }
});

it("uses an existing payment area only when the merchant supports lookup by link", async () => {
  const { provider, routes } = testMerchant({ ...sandbox, useOrderLink: true });
  routes.set(
    "/api/orders_management",
    Response.json({ operation_status: "success", orders: [{ ...waiting, order_link: zoneUrl }] }),
  );
  expect(await provider.find(purchase)).toEqual({
    ...terms,
    status: "open",
    action: { kind: "embedded", provider: "mips", url: zoneUrl },
  });
  expect(await mipsProvider(sandbox).find(purchase)).toEqual({ ...terms, status: "pending" });
});

it("keeps a missing or failed order pending until mIPS confirms closure", async () => {
  const { provider, routes } = testMerchant();
  routes.set("/api/orders_management", Response.json({ operation_status: "success", orders: [] }));
  expect(await provider.find(purchase)).toBeNull();
  expect(await provider.read(purchase, reference)).toEqual({ ...terms, status: "pending" });
  for (const order_status of ["fail", "waiting", "unknown"]) {
    routes.set(
      "/api/orders_management",
      Response.json({ operation_status: "success", orders: [{ ...order, order_status }] }),
    );
    expect(await provider.read(purchase, reference)).toEqual({ ...terms, status: "pending" });
  }
  for (const order_status of ["expired", "cancelled"]) {
    routes.set(
      "/api/orders_management",
      Response.json({ operation_status: "success", orders: [{ ...order, order_status }] }),
    );
    expect(await provider.read(purchase, reference)).toEqual({ ...terms, status: "expired" });
  }
});

it("withholds an action when a concurrent lookup shows the buyer already paid", async () => {
  const { provider, routes } = testMerchant();
  routes.set(
    "/api/orders_management",
    Response.json({ operation_status: "success", orders: [paid] }),
  );
  expect(await provider.start(purchase)).toEqual({
    ...terms,
    status: "paid",
    paymentId: reference,
  });
});

it.each([
  '<iframe src="https://go.mips.mu.example.org/payment"></iframe>',
  '<iframe src="https://evil.example@go.mips.mu/"></iframe>',
  '<script src="https://go.mips.mu/gomips.js"></script>',
  '<iframe src="javascript:alert(1)"></iframe>',
  '<iframe src="https://go.mips.mu/first"></iframe><iframe src="https://go.mips.mu/second"></iframe>',
])("rejects untrusted or ambiguous payment-zone markup %s", async (html) => {
  const { provider, routes } = testMerchant();
  routes.set("/api/load_payment_zone", zone(html));
  await expect(provider.start(purchase)).rejects.toThrow(/mIPS/u);
});

it.each([
  { id_order: "different-order" },
  { amount: 1999 },
  { amount: 19.991 },
  { amount: 19.98 },
  { currency: "USD" },
  { id_merchant: "otherMerchant" },
  { id_entity: "otherEntity" },
])("refuses a successful order with different terms %j", async (mismatch) => {
  const { provider, routes } = testMerchant();
  routes.set(
    "/api/orders_management",
    Response.json({ operation_status: "success", orders: [{ ...paid, ...mismatch }] }),
  );
  await expect(provider.read(purchase, reference)).rejects.toThrow(/mIPS/u);
});

it("requires the configured order amount unit and never guesses based on the expected total", async () => {
  const { provider, routes } = testMerchant({ ...sandbox, orderAmountUnit: "minor" });
  routes.set(
    "/api/orders_management",
    Response.json({ operation_status: "success", orders: [paid] }),
  );
  await expect(provider.read(purchase, reference)).rejects.toThrow(/mIPS/u);
  routes.set(
    "/api/orders_management",
    Response.json({ operation_status: "success", orders: [{ ...paid, amount: 1999 }] }),
  );
  expect((await provider.read(purchase, reference)).status).toBe("paid");
});

it("confirms an account only if mIPS answers for its operator", async () => {
  const { provider, routes } = testMerchant();
  routes.set("/api/orders_management", Response.json({ operation_status: "success" }));
  await provider.check(null);
  routes.set("/api/orders_management", Response.json({ operation_status: "fail" }));
  await expect(provider.check(null)).rejects.toThrow(/mIPS/u);
});

it("rejects a mismatched session and ambiguous order history", async () => {
  const { provider, routes } = testMerchant();
  await expect(provider.read(purchase, "other")).rejects.toThrow(/mIPS/u);
  routes.set(
    "/api/orders_management",
    Response.json({ operation_status: "success", orders: [paid, waiting] }),
  );
  await expect(provider.read(purchase, reference)).rejects.toThrow(/mIPS/u);
});

it("answers first, then asks mIPS to decrypt the original ciphertext and returns only a pointer", async () => {
  const { provider, requests } = testMerchant();
  const headers = new Headers({ "content-type": "application/x-www-form-urlencoded" });
  expect(await provider.verify("crypted_callback=cipher+/data%3D%3D", headers)).toEqual({
    encrypted: "cipher+/data==",
  });
  expect(requests).toEqual([]);
  expect(await provider.decrypt?.("cipher+/data==")).toEqual({
    sessionId: reference,
    checkoutId: purchase.checkoutId,
  });
  const [request] = requests;
  if (!request) throw new Error("Missing mIPS IMN request.");
  expect(request.url).toBe("https://api.mips.mu/api/decrypt_imn_data");
  expect(await request.json()).toEqual({
    authentify,
    received_crypted_data: "cipher+/data==",
    salt: "fake-salt",
    cipher_key: "fake-key",
  });
});

it("rechecks even a repeated success callback against the merchant's current order status", async () => {
  const { provider, routes } = testMerchant();
  routes.set("/api/decrypt_imn_data", Response.json({ status: "success", data: notification }));
  const body = JSON.stringify({ crypted_callback: "sample==" });
  expect(await provider.verify(body, new Headers())).toEqual({ encrypted: "sample==" });
  const pointer = { sessionId: reference, checkoutId: purchase.checkoutId };
  expect(await provider.decrypt?.("sample==")).toEqual(pointer);
  expect((await provider.read(purchase, reference)).status).toBe("pending");
  routes.set(
    "/api/orders_management",
    Response.json({ operation_status: "success", orders: [paid] }),
  );
  expect(await provider.decrypt?.("sample==")).toEqual(pointer);
  expect(await provider.read(purchase, reference)).toEqual({
    ...terms,
    status: "paid",
    paymentId: reference,
  });
});

it("does not forward unsigned claims, ambiguous callbacks or oversized notices", async () => {
  const { provider } = testMerchant();
  for (const body of [
    JSON.stringify(notification),
    "crypted_callback=a&crypted_callback=b",
    "{bad",
    "crypted_callback=" + "A".repeat(16 * 1024),
  ]) {
    expect(await provider.verify(body, new Headers())).toBe("forged");
  }
});

it.each([
  { operation_status: "fail", operation_details: "rejected" },
  { status: "fail", id_order: reference },
  { ...notification, id_order: "zzzzzzzzzzzzzzzzzzzzzzzzz" },
  { ...notification, id_merchant: "another" },
])("ignores a refused or mismatched IMN %j", async (reply) => {
  const { provider, routes } = testMerchant();
  routes.set("/api/decrypt_imn_data", Response.json(reply));
  expect(await provider.decrypt?.("abc")).toBeNull();
});

it("returns a retryable error without leaking the provider's message or card data", async () => {
  const { provider, routes } = testMerchant();
  routes.set(
    "/api/decrypt_imn_data",
    Response.json({ card_details: "private", reason: "private" }),
  );
  await expect(provider.decrypt?.("abc")).rejects.toThrow(
    /^Could not verify the mIPS response\.$/u,
  );
  routes.set("/api/decrypt_imn_data", Response.json({ operation_status: "fail" }, { status: 503 }));
  await expect(provider.decrypt?.("abc")).rejects.toThrow(
    /^Could not verify the mIPS response\.$/u,
  );
});

it("allows only the configured currencies and embedded presentation", async () => {
  const { provider, requests } = testMerchant();
  expect(provider.refunds).toBeUndefined();
  expect(provider.capabilities).toEqual([
    { currency: "MUR", presentation: "embedded" },
    { currency: "EUR", presentation: "embedded" },
  ]);
  for (const change of [{ presentation: "hosted" as const }, { currency: "USD" }, { amount: 99 }])
    expect(await provider.start({ ...purchase, ...change })).toEqual({ status: "rejected" });
  await expect(provider.start({ ...purchase, checkoutId: "not-a-uuid" })).rejects.toThrow(/mIPS/u);
  expect(requests).toEqual([]);
});

it.each([
  ["00000000-0000-4000-8000-000000000001", "0000000001d7tmz9j2abdrls1"],
  ["ffffffff-ffff-4fff-bfff-ffffffffffff", "f5lxx1zz5lwcdu4tjbwk8bt33"],
])(
  "preserves all digits of checkout %s in mIPS requests and notices",
  async (checkoutId, id_order) => {
    const { provider, routes } = testMerchant();
    routes.set(
      "/api/orders_management",
      Response.json({ operation_status: "success", orders: [{ ...paid, id_order }] }),
    );
    routes.set("/api/decrypt_imn_data", Response.json({ ...notification, id_order }));
    expect(await provider.find({ ...purchase, checkoutId })).toEqual({
      ...terms,
      id: id_order,
      checkoutId,
      status: "paid",
      paymentId: id_order,
    });
    expect(await provider.decrypt?.("abc")).toEqual({
      sessionId: id_order,
      checkoutId,
    });
  },
);

it("withholds a recovered order link outside the sandbox's payment origin", async () => {
  const { provider, routes } = testMerchant({ ...sandbox, useOrderLink: true });
  routes.set(
    "/api/orders_management",
    Response.json({
      operation_status: "success",
      orders: [{ ...waiting, order_link: "https://go2.mips.mu/pay" }],
    }),
  );
  await expect(provider.find(purchase)).rejects.toThrow(/mIPS/u);
});

it("keeps the original order reference when a retry races the first start", async () => {
  const { provider, requests } = testMerchant({ ...sandbox, useOrderLink: true });
  const [session, recovered] = await Promise.all([
    provider.start(purchase),
    provider.find(purchase),
  ]);
  expect(session).toMatchObject({ id: reference, status: "open" });
  expect(recovered).toEqual({ ...terms, status: "pending" });
  for (const request of requests) {
    expect(await request.json()).toMatchObject({
      order: { id_order: "7fjk7xlr24oir13djcy2f88wh", amount: 19.99, currency: "MUR" },
    });
  }
});

it("reports a refused payment zone, unless a repeated start finds the original order", async () => {
  const { provider, routes } = testMerchant();
  routes.set(
    "/api/load_payment_zone",
    Response.json({ answer: { operation_status: "fail", operation_details: "refused" } }),
  );
  routes.set("/api/orders_management", Response.json({ operation_status: "success", orders: [] }));
  expect(await provider.start(purchase)).toEqual({ status: "rejected" });
  routes.set(
    "/api/orders_management",
    Response.json({ operation_status: "success", orders: [paid] }),
  );
  expect(await provider.start(purchase)).toMatchObject({ status: "paid" });
});

it("closes an unpaid order and leaves one with an unfamiliar status pending", async () => {
  const { provider, routes } = testMerchant();
  const expired = { status: "expired", lateUntil: purchase.expiresAt + 345_600_000 };
  for (const [order_status, session] of [
    ["waiting", expired],
    ["fail", expired],
    ["processing", { status: "pending" }],
    ["success", { status: "paid" }],
  ] as const) {
    routes.set(
      "/api/orders_management",
      Response.json({ operation_status: "success", orders: [{ ...order, order_status }] }),
    );
    expect(await provider.expire(purchase, reference)).toMatchObject(session);
  }
});
