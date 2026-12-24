import type { PaymentRequest, RefundRequest } from "@pakshi/payment-service";
import { afterEach, expect, it, vi } from "vitest";

import { razorpayProvider } from "../../src/provider.ts";

const settings = {
  merchant: "acc_Walks",
  keyId: "rzp_test_Walks",
  keySecret: "sample_secret",
  webhookSecret: "sample_webhook_secret",
  capabilities: [
    { currency: "INR", presentation: "embedded" },
    { currency: "INR", presentation: "hosted" },
    { currency: "MUR", presentation: "embedded" },
  ],
  enableRefunds: true,
} satisfies Parameters<typeof razorpayProvider>[0];

const embedded: PaymentRequest = {
  checkoutId: "7d880775-df21-4dba-8256-f0d2a79db611",
  amount: 75000,
  currency: "INR",
  title: "Harbour Loop",
  email: "asha@walks.example",
  createdAt: Date.now(),
  expiresAt: 1_790_000_000_500,
  presentation: "embedded",
  returnUrl: "https://walks.example/thanks",
};
const hosted: PaymentRequest = { ...embedded, presentation: "hosted" };
const order = {
  id: "order_Walks",
  entity: "order",
  amount: 75000,
  amount_paid: 0,
  amount_due: 75000,
  currency: "INR",
  receipt: embedded.checkoutId,
  status: "created",
  attempts: 0,
  notes: { pakshi_merchant: "acc_Walks" },
};
const paid = { ...order, status: "paid", amount_paid: 75000, amount_due: 0, attempts: 1 };
const captured = {
  id: "pay_Walks",
  entity: "payment",
  amount: 75000,
  amount_refunded: 0,
  currency: "INR",
  status: "captured",
  captured: true,
  order_id: "order_Walks",
  email: "private@example.org",
};
const payments = { entity: "collection", count: 1, items: [captured] };
const link = {
  id: "plink_Walks",
  reference_id: hosted.checkoutId,
  amount: 75000,
  amount_paid: 0,
  currency: "INR",
  accept_partial: false,
  status: "created",
  payments: null,
  short_url: "https://rzp.io/i/walks",
  notes: { pakshi_merchant: "acc_Walks" },
};
const paidLink = {
  ...link,
  status: "paid",
  amount_paid: 75000,
  order_id: "order_Walks",
  payments: [{ amount: 75000, status: "captured", payment_id: "pay_Walks" }],
};
const orderPath = "GET /v1/orders/order_Walks";
const paymentsPath = "GET /v1/orders/order_Walks/payments";
const linkPath = "GET /v1/payment_links/plink_Walks";
const orderAction = {
  kind: "embedded",
  provider: "razorpay",
  keyId: "rzp_test_Walks",
  orderId: "order_Walks",
  amount: 75000,
  currency: "INR",
};
const orderLookup = "GET /v1/orders?receipt=7d880775-df21-4dba-8256-f0d2a79db611";
const linkLookup = "GET /v1/payment_links?reference_id=7d880775-df21-4dba-8256-f0d2a79db611";

function testAccount() {
  const orders = new Set<string>();
  const routes = new Map([
    ["POST /v1/orders", Response.json(order)],
    ["POST /v1/payment_links", Response.json(link)],
    [orderPath, Response.json(order)],
    [linkPath, Response.json(link)],
    [paymentsPath, Response.json(payments)],
    ["GET /v1/payments/pay_Walks", Response.json(captured)],
  ]);
  const writes: Request[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    const { origin, pathname, search } = new URL(request.url);
    if (request.method !== "GET") writes.push(request);
    if (
      origin !== "https://api.razorpay.com" ||
      request.headers.get("Authorization") !== "Basic " + btoa("rzp_test_Walks:sample_secret")
    ) {
      return new Response(null, { status: 401 });
    }
    if (request.method === "POST" && pathname === "/v1/orders") {
      const body = await request.clone().text();
      if (orders.has(body)) {
        return Response.json(
          { error: { code: "BAD_REQUEST_ERROR", description: "Duplicate receipt" } },
          { status: 400 },
        );
      }
      orders.add(body);
    }
    return (
      routes.get(request.method + " " + pathname + search)?.clone() ??
      new Response(null, { status: 404 })
    );
  });
  return { provider: razorpayProvider(settings), routes, writes };
}

afterEach(() => vi.unstubAllGlobals());

it("uses the original receipt for simultaneous Orders and gives the browser only checkout fields", async () => {
  const { provider, writes, routes } = testAccount();
  routes.set(orderLookup, Response.json({ entity: "collection", count: 1, items: [order] }));
  const sessions = await Promise.all([provider.start(embedded), provider.start(embedded)]);
  for (const session of sessions) {
    expect(session).toEqual({
      id: "order_Walks",
      checkoutId: embedded.checkoutId,
      amount: 75000,
      currency: "INR",
      status: "open",
      action: orderAction,
    });
  }
  expect(writes.length).toBeGreaterThan(0);
  for (const request of writes) {
    expect(await request.json()).toEqual({
      amount: 75000,
      currency: "INR",
      receipt: embedded.checkoutId,
      partial_payment: false,
      notes: { pakshi_merchant: "acc_Walks" },
    });
  }
});

it("recovers the exact merchant order by receipt after a lost create response without another write", async () => {
  const { provider, routes, writes } = testAccount();
  routes.set("POST /v1/orders", new Response('{"id":"order_'));
  await expect(provider.start(embedded)).rejects.toThrow(/Razorpay/u);
  writes.length = 0;
  routes.set(
    orderLookup,
    Response.json({
      entity: "collection",
      count: 2,
      items: [{ ...order, receipt: embedded.checkoutId + "0", id: "order_Elsewhere" }, order],
    }),
  );
  expect(await provider.find(embedded)).toMatchObject({
    id: "order_Walks",
    status: "open",
    action: orderAction,
  });
  expect(writes).toEqual([]);
});

it("reports a missing order and refuses to choose between two", async () => {
  const { provider, routes, writes } = testAccount();
  routes.set(orderLookup, Response.json({ entity: "collection", count: 0, items: [] }));
  expect(await provider.find(embedded)).toBeNull();
  routes.set(
    orderLookup,
    Response.json({
      entity: "collection",
      count: 2,
      items: [order, { ...order, id: "order_other" }],
    }),
  );
  await expect(provider.find(embedded)).rejects.toThrow(/Razorpay/u);
  expect(writes).toEqual([]);
});

it.each([
  { currency: "USD" },
  { amount: 70000 },
  { receipt: "other-checkout" },
  { notes: { pakshi_merchant: "acc_Foreign" } },
  { id: "order_Wrong" },
])("rejects an order that does not match the saved purchase %j", async (mismatch) => {
  const { provider, routes } = testAccount();
  routes.set(orderPath, Response.json({ ...order, ...mismatch }));
  await expect(provider.read(embedded, order.id)).rejects.toThrow(/Razorpay/u);
});

it("waits for capture before settling an order after the browser closes", async () => {
  const { provider, routes } = testAccount();
  const authorized = { ...captured, status: "authorized", captured: false };
  routes.set(orderPath, Response.json({ ...order, status: "attempted", attempts: 1 }));
  routes.set(paymentsPath, Response.json({ ...payments, items: [authorized] }));
  expect(await provider.read(embedded, order.id)).toEqual({
    status: "pending",
    id: "order_Walks",
    checkoutId: embedded.checkoutId,
    amount: 75000,
    currency: "INR",
  });
  routes.set(orderPath, Response.json(paid));
  expect((await provider.read(embedded, order.id)).status).toBe("pending");
  routes.set(
    paymentsPath,
    Response.json({
      ...payments,
      count: 2,
      items: [{ ...captured, id: "pay_Other", status: "failed", captured: false }, captured],
    }),
  );
  expect(await provider.read(embedded, order.id)).toEqual({
    status: "paid",
    id: "order_Walks",
    paymentId: "pay_Walks",
    checkoutId: embedded.checkoutId,
    amount: 75000,
    currency: "INR",
  });
});

it.each([{ currency: "GBP" }, { amount: 74000 }, { order_id: "order_other" }, { captured: false }])(
  "withholds settlement for a mismatched charge %j",
  async (mismatch) => {
    const { provider, routes } = testAccount();
    routes.set(orderPath, Response.json(paid));
    routes.set(paymentsPath, Response.json({ ...payments, items: [{ ...captured, ...mismatch }] }));
    expect((await provider.read(embedded, order.id)).status).toBe("pending");
  },
);

it("uses a Standard Payment Link with partial payments and notifications disabled", async () => {
  const { provider, writes } = testAccount();
  expect(await provider.start(hosted)).toEqual({
    id: "plink_Walks",
    checkoutId: hosted.checkoutId,
    amount: 75000,
    currency: "INR",
    status: "open",
    action: { kind: "hosted", url: "https://rzp.io/i/walks" },
  });
  const [request] = writes;
  if (!request) throw new Error("No payment link request.");
  expect(await request.json()).toEqual({
    amount: 75000,
    currency: "INR",
    reference_id: hosted.checkoutId,
    description: "Harbour Loop",
    customer: { email: "asha@walks.example" },
    accept_partial: false,
    expire_by: 1_790_000_000,
    callback_method: "get",
    callback_url: "https://walks.example/thanks",
    notify: { sms: false, email: false },
    notes: { pakshi_merchant: "acc_Walks" },
  });
});

it("recovers a paid link by reference and verifies the underlying payment", async () => {
  const { provider, routes, writes } = testAccount();
  routes.set(linkLookup, Response.json({ payment_links: [{ ...paidLink, payments: [] }] }));
  routes.set(linkPath, Response.json(paidLink));
  expect(await provider.find(hosted)).toEqual({
    id: "plink_Walks",
    checkoutId: hosted.checkoutId,
    amount: 75000,
    currency: "INR",
    status: "paid",
    paymentId: "pay_Walks",
  });
  routes.set("GET /v1/payments/pay_Walks", Response.json({ ...captured, order_id: "order_Wrong" }));
  expect((await provider.read(hosted, link.id)).status).toBe("pending");
  expect(writes).toEqual([]);
});

it("does not repeat an expired link while a payment is still in flight", async () => {
  const { provider, routes } = testAccount();
  routes.set(linkPath, Response.json({ ...link, status: "expired", order_id: "order_Walks" }));
  routes.set(
    paymentsPath,
    Response.json({ ...payments, items: [{ ...captured, captured: false, status: "authorized" }] }),
  );
  expect((await provider.read(hosted, link.id)).status).toBe("pending");
  routes.set(paymentsPath, Response.json({ entity: "collection", count: 0, items: [] }));
  expect((await provider.read(hosted, link.id)).status).toBe("expired");
});

it("rejects links on another origin or for a different account", async () => {
  const { provider, routes } = testAccount();
  routes.set(linkPath, Response.json({ ...link, short_url: "https://rzp.io.example.org/pay" }));
  await expect(provider.read(hosted, link.id)).rejects.toThrow(/Razorpay/u);
  routes.set(linkPath, Response.json({ ...link, notes: { pakshi_merchant: "acc_Wrong" } }));
  await expect(provider.read(hosted, link.id)).rejects.toThrow(/Razorpay/u);
});

it("refuses unsupported account capabilities before issuing an action", async () => {
  const { provider, writes } = testAccount();
  for (const request of [
    { ...hosted, currency: "MUR" },
    { ...embedded, amount: 99 },
  ])
    expect(await provider.start(request)).toEqual({ status: "rejected" });
  expect(writes).toEqual([]);
});

async function signedEvent(
  event: string,
  payload: {
    payment?: { entity: { order_id: string } };
    order?: { entity: { id: string; receipt: string } };
    payment_link?: { entity: typeof link | typeof paidLink };
    refund?: { entity: { payment_id: string } };
    dispute?: { entity: { payment_id: string } };
  },
  account = "acc_Walks",
) {
  const body = JSON.stringify({ entity: "event", account_id: account, event, payload });
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode("sample_webhook_secret"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  return {
    body,
    headers: new Headers({ "X-Razorpay-Signature": new Uint8Array(signature).toHex() }),
  };
}

it("checks the raw signature and merchant of a payment callback without asking Razorpay", async () => {
  const { provider } = testAccount();
  vi.stubGlobal("fetch", () => expect.unreachable("Razorpay is waiting for the answer"));
  const payload = { payment: { entity: captured } };
  const { body, headers } = await signedEvent("payment.captured", payload);
  expect(await provider.verify(body, headers)).toEqual({ sessionId: "order_Walks" });
  expect(await provider.verify(body + " ", headers)).toBe("forged");
  expect(await provider.verify(body, new Headers())).toBe("forged");
  const foreign = await signedEvent("payment.captured", payload, "acc_Foreign");
  const settled = await signedEvent("settlement.processed", {});
  for (const event of [foreign, settled])
    expect(await provider.verify(event.body, event.headers)).toBe("unrelated");
});

it("takes the hosted session ID from the link even when the event also contains an order", async () => {
  const { provider } = testAccount();
  const { body, headers } = await signedEvent("payment_link.paid", {
    payment_link: { entity: paidLink },
    order: { entity: paid },
    payment: { entity: captured },
  });
  expect(await provider.verify(body, headers)).toEqual({
    checkoutId: hosted.checkoutId,
    sessionId: "plink_Walks",
  });
});

const refund: RefundRequest = {
  payment: {
    id: "order_Walks",
    checkoutId: embedded.checkoutId,
    amount: 75000,
    currency: "INR",
    paymentId: "pay_Walks",
    status: "paid",
  },
  reference: "walks-refund-1",
  amount: 25000,
  createdAt: Date.now(),
};
const pendingRefund = {
  id: "rfnd_Walks",
  entity: "refund",
  payment_id: "pay_Walks",
  amount: 25000,
  currency: "INR",
  status: "pending",
  receipt: "walks-refund-1",
};

it("sends a normal refund once per refund reference and reconciles the provider's current status", async () => {
  const { provider, routes, writes } = testAccount();
  const { refunds } = provider;
  if (!refunds) throw new Error("No refunds for account.");
  routes.set(orderPath, Response.json(paid));
  routes.set("POST /v1/payments/pay_Walks/refund", Response.json(pendingRefund));
  routes.set("GET /v1/refunds/rfnd_Walks", Response.json(pendingRefund));
  expect(await refunds.start(refund)).toEqual({
    status: "pending",
    currency: "INR",
    amount: 25000,
    id: "rfnd_Walks",
    paymentId: "pay_Walks",
  });
  const [request] = writes;
  if (!request) throw new Error("No refund request.");
  expect(request.headers.get("X-Refund-Idempotency")).toBe("walks-refund-1");
  expect(await request.json()).toEqual({
    amount: 25000,
    receipt: "walks-refund-1",
    speed: "normal",
  });
  routes.set(
    "GET /v1/refunds/rfnd_Walks",
    Response.json({ ...pendingRefund, status: "processed" }),
  );
  expect((await refunds.start(refund)).status).toBe("succeeded");
});

const refundPath = "POST /v1/payments/pay_Walks/refund";
const refundsPath = "GET /v1/payments/pay_Walks/refunds?count=100";

function refusal(description: string) {
  const error = { code: "BAD_REQUEST_ERROR", description, source: null, step: null, reason: null };
  return Response.json({ error: { ...error, metadata: {} } }, { status: 400 });
}

it.each(["Duplicate receipt found for this refund request.", "Refund has already been processed."])(
  "finds the partial refund that a lost reply hid when a retry gets %j",
  async (reason) => {
    const { provider, routes } = testAccount();
    const { refunds } = provider;
    if (!refunds) throw new Error("No refunds for account.");
    routes.set(refundPath, new Response('{"id":"rfnd_'));
    await expect(refunds.start(refund)).rejects.toThrow(/Razorpay/u);

    const processed = { ...pendingRefund, status: "processed" };
    const earlier = { ...processed, id: "rfnd_Desk", receipt: null };
    routes.set(refundPath, refusal(reason));
    routes.set(refundsPath, Response.json({ entity: "collection", items: [earlier] }));
    await expect(refunds.start(refund)).rejects.toThrow(/Razorpay/u);

    routes.set(refundsPath, Response.json({ entity: "collection", items: [earlier, processed] }));
    routes.set("GET /v1/refunds/rfnd_Walks", Response.json(processed));
    expect(await refunds.start(refund)).toEqual({
      id: "rfnd_Walks",
      paymentId: "pay_Walks",
      amount: 25000,
      currency: "INR",
      status: "succeeded",
    });
  },
);

it("leaves a refund open when Razorpay can't say whether it exists", async () => {
  const { provider, routes } = testAccount();
  const { refunds } = provider;
  if (!refunds) throw new Error("No refunds for account.");
  routes.set(refundsPath, Response.json({ entity: "collection", items: [] }));
  routes.set(
    refundPath,
    refusal("Request failed because another payment operation is in progress."),
  );
  await expect(refunds.start(refund)).rejects.toThrow(/Razorpay/u);

  routes.set(refundPath, refusal("Refund has already been processed."));
  for (const status of [400, 502]) {
    routes.set(refundsPath, Response.json({ error: { code: "ERROR" } }, { status }));
    await expect(refunds.start(refund)).rejects.toThrow(/Razorpay/u);
  }
});

it("doesn't call a refund refused when only the check after it fails", async () => {
  const { provider, routes } = testAccount();
  const { refunds } = provider;
  if (!refunds) throw new Error("No refunds for account.");
  routes.set("POST /v1/payments/pay_Walks/refund", Response.json(pendingRefund));
  routes.set(
    "GET /v1/refunds/rfnd_Walks",
    Response.json({ error: { code: "BAD_REQUEST_ERROR" } }, { status: 400 }),
  );
  await expect(refunds.start(refund)).rejects.toThrow(/Razorpay/u);
});

it("refuses to refund a different payment or an amount beyond the original charge", async () => {
  const { provider, routes, writes } = testAccount();
  if (!provider.refunds) throw new Error("No refunds for account.");
  routes.set(orderPath, Response.json(paid));
  await expect(provider.refunds.start({ ...refund, amount: 75001 })).rejects.toThrow(/Razorpay/u);
  await expect(
    provider.refunds.start({ ...refund, payment: { ...refund.payment, paymentId: "pay_other" } }),
  ).rejects.toThrow(/Razorpay/u);
  expect(writes).toEqual([]);
});

it.each([
  { currency: "USD" },
  { payment_id: "pay_wrong" },
  { receipt: "other" },
  { amount: 75000 },
  { id: "rfnd_other" },
])("rejects a refund for another request %j", async (mismatch) => {
  const { provider, routes } = testAccount();
  if (!provider.refunds) throw new Error("No refunds for account.");
  routes.set("POST /v1/payments/pay_Walks/refund", Response.json(pendingRefund));
  routes.set(
    "GET /v1/refunds/rfnd_Walks",
    Response.json({ ...pendingRefund, status: "processed", ...mismatch }),
  );
  await expect(provider.refunds.start(refund)).rejects.toThrow(/Razorpay/u);
});

it("omits refunds when the merchant has not enabled them", () => {
  expect(razorpayProvider({ ...settings, enableRefunds: false }).refunds).toBeUndefined();
});

it("recovers a lost full refund even after the payment is already refunded", async () => {
  const { provider, routes, writes } = testAccount();
  if (!provider.refunds) throw new Error("No refunds for account.");
  routes.set(orderPath, Response.json(paid));
  routes.set(
    "GET /v1/payments/pay_Walks",
    Response.json({ ...captured, status: "refunded", amount_refunded: 75000 }),
  );
  const processed = { ...pendingRefund, amount: 75000, status: "processed" };
  routes.set(
    "GET /v1/payments/pay_Walks/refunds?count=100",
    Response.json({ entity: "collection", count: 1, items: [processed] }),
  );
  routes.set("GET /v1/refunds/rfnd_Walks", Response.json(processed));
  expect(await provider.refunds.start({ ...refund, amount: 75000 })).toEqual({
    status: "succeeded",
    id: "rfnd_Walks",
    paymentId: "pay_Walks",
    amount: 75000,
    currency: "INR",
  });
  expect(writes).toEqual([]);
});

it("lets the buyer try another card after a decline, on the same order or link", async () => {
  const { provider, routes } = testAccount();
  const declined = { ...captured, status: "failed", captured: false };
  routes.set(paymentsPath, Response.json({ ...payments, items: [declined] }));
  routes.set(orderPath, Response.json({ ...order, status: "attempted", attempts: 1 }));
  expect(await provider.read(embedded, order.id)).toMatchObject({
    status: "open",
    action: orderAction,
  });
  routes.set(linkPath, Response.json({ ...link, order_id: "order_Walks" }));
  expect(await provider.read(hosted, link.id)).toMatchObject({
    status: "open",
    action: { kind: "hosted", url: "https://rzp.io/i/walks" },
  });
});

it("closes an unpaid order or link, but not one with a charge in flight", async () => {
  const { provider, routes, writes } = testAccount();
  expect(await provider.expire(embedded, order.id)).toMatchObject({
    status: "expired",
    lateUntil: embedded.expiresAt + 345_600_000,
  });
  routes.set(orderPath, Response.json({ ...order, status: "attempted", attempts: 1 }));
  routes.set(
    paymentsPath,
    Response.json({ ...payments, items: [{ ...captured, status: "authorized", captured: false }] }),
  );
  expect((await provider.expire(embedded, order.id)).status).toBe("pending");
  expect(writes).toEqual([]);

  const cancelPath = "POST /v1/payment_links/plink_Walks/cancel";
  const cancelled = { ...link, status: "cancelled" };
  routes.set(cancelPath, Response.json(cancelled));
  routes.set(linkPath, Response.json(cancelled));
  const closed = await provider.expire(hosted, link.id);
  expect(closed.status).toBe("expired");
  expect(closed).not.toHaveProperty("lateUntil");
  routes.set(cancelPath, Response.json({ error: { code: "BAD_REQUEST_ERROR" } }, { status: 400 }));
  routes.set(linkPath, Response.json(paidLink));
  expect(await provider.expire(hosted, link.id)).toMatchObject({
    status: "paid",
    paymentId: "pay_Walks",
  });
});

it("ends a checkout whose late payment Razorpay returned without capturing", async () => {
  const { provider, routes } = testAccount();
  const returned = { ...captured, status: "refunded", captured: false, amount_refunded: 75000 };
  routes.set(paymentsPath, Response.json({ ...payments, items: [returned] }));
  routes.set(orderPath, Response.json({ ...order, status: "attempted", attempts: 1 }));
  expect((await provider.expire(embedded, order.id)).status).toBe("expired");
  routes.set(linkPath, Response.json({ ...link, status: "expired", order_id: "order_Walks" }));
  expect((await provider.read(hosted, link.id)).status).toBe("expired");
});

it("tells a refusal from an unanswered request, for checkouts and refunds alike", async () => {
  const { provider, routes } = testAccount();
  const { refunds } = provider;
  if (!refunds) throw new Error("No refunds for account.");
  const reply = (status: number) =>
    Response.json({ error: { code: "BAD_REQUEST_ERROR", description: "No" } }, { status });
  routes.set(linkLookup, Response.json({ payment_links: [] }));
  const unrelated = { ...pendingRefund, receipt: "another-refund" };
  routes.set(refundsPath, Response.json({ entity: "collection", items: [unrelated] }));
  routes.set("POST /v1/payment_links", reply(400));
  routes.set("POST /v1/payments/pay_Walks/refund", reply(400));
  expect(await provider.start(hosted)).toEqual({ status: "rejected" });
  expect(await refunds.start(refund)).toEqual({ status: "rejected" });
  for (const status of [401, 409, 429, 502]) {
    routes.set("POST /v1/payment_links", reply(status));
    routes.set("POST /v1/payments/pay_Walks/refund", reply(status));
    await expect(provider.start(hosted)).rejects.toThrow(/Razorpay/u);
    await expect(refunds.start(refund)).rejects.toThrow(/Razorpay/u);
  }
});

it("lists every refund and dispute of a payment, whoever started it", async () => {
  const { provider, routes } = testAccount();
  const disputes = "GET /v1/disputes?from=1770000000&count=100&skip=";
  const request = { ...embedded, createdAt: 1_770_000_000_900 };
  const dispute = {
    id: "disp_Walks",
    payment_id: "pay_Walks",
    amount: 75000,
    currency: "INR",
    phase: "chargeback",
  };
  routes.set(
    "GET /v1/payments/pay_Walks/refunds?count=100",
    Response.json({
      items: [{ ...pendingRefund, id: "rfnd_Desk", receipt: null, status: "processed" }],
    }),
  );
  routes.set(
    disputes + "0",
    Response.json({
      has_more: true,
      items: [{ ...dispute, id: "disp_Other", payment_id: "pay_Other", status: "lost" }],
    }),
  );
  for (const [status, outcome] of [
    ["open", "pending"],
    ["lost", "succeeded"],
    ["won", "failed"],
    ["closed", "failed"],
  ] as const) {
    routes.set(
      disputes + "100",
      Response.json({ has_more: false, items: [{ ...dispute, status }] }),
    );
    expect(await provider.reversals(request, "pay_Walks")).toEqual([
      { id: "rfnd_Desk", kind: "refund", reference: null, amount: 25000, status: "succeeded" },
      { id: "disp_Walks", kind: "dispute", reference: null, amount: 75000, status: outcome },
    ]);
  }
  routes.set(disputes + "0", Response.json({ entity: "collection" }));
  expect(await provider.reversals(request, "pay_Walks")).toHaveLength(1);
});

it.each(["fraud", "retrieval"])(
  "ignores a bank's %s query unless the merchant loses money",
  async (phase) => {
    const { provider, routes } = testAccount();
    routes.set("GET /v1/payments/pay_Walks/refunds?count=100", Response.json({ items: [] }));
    const query = { id: "disp_Walks", payment_id: "pay_Walks", amount: 75000, currency: "INR" };
    const report = (status: string) =>
      routes.set(
        "GET /v1/disputes?from=1770000000&count=100&skip=0",
        Response.json({ has_more: false, items: [{ ...query, phase, status }] }),
      );
    const request = { ...embedded, createdAt: 1_770_000_000_900 };
    for (const status of ["open", "under_review", "closed"]) {
      report(status);
      expect(await provider.reversals(request, "pay_Walks")).toEqual([]);
    }
    report("lost");
    expect(await provider.reversals(request, "pay_Walks")).toMatchObject([
      { id: "disp_Walks", kind: "dispute", status: "succeeded" },
    ]);
  },
);

it("confirms an account only if the key can read its checkouts and not another account's", async () => {
  const { provider, routes, writes } = testAccount();
  const known = { sessionId: order.id, presentation: "embedded" } as const;
  const mine = { ...known, merchant: "acc_Walks" };
  const other = { ...known, merchant: "acc_Old" };
  routes.set("GET /v1/orders?count=1", Response.json({ items: [] }));
  await provider.check(null);
  await provider.check(mine);
  // This key can read a checkout of the other account, so the operator has forgotten the new key.
  routes.set(orderPath, Response.json({ ...order, notes: { pakshi_merchant: "acc_Old" } }));
  await expect(provider.check(other)).rejects.toThrow(/belongs to another account/u);
  const unknown = { error: { description: "The id provided does not exist" } };
  routes.set(orderPath, Response.json(unknown, { status: 400 }));
  await provider.check(other);
  await expect(provider.check(mine)).rejects.toThrow(/belongs to another account/u);
  routes.set("GET /v1/orders?count=1", Response.json({}, { status: 401 }));
  await expect(provider.check(null)).rejects.toThrow(/Razorpay/u);
  expect(writes).toEqual([]);
});

it("points refund and dispute events at the payment to read again", async () => {
  const { provider } = testAccount();
  const entity = { payment_id: "pay_Walks" };
  for (const { body, headers } of [
    await signedEvent("refund.processed", { refund: { entity }, payment: { entity: captured } }),
    await signedEvent("payment.dispute.lost", {
      dispute: { entity },
      payment: { entity: captured },
    }),
  ])
    expect(await provider.verify(body, headers)).toEqual({ paymentId: "pay_Walks" });
});
