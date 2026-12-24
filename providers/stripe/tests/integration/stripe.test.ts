import type { PaymentRequest, RefundRequest } from "@pakshi/payment-service";
import Stripe from "stripe";
import { afterEach, expect, it, vi } from "vitest";

import { stripeProvider } from "../../src/index.ts";

const config = {
  merchant: "acct_walks",
  secretKey: "sk_test_walks",
  webhookSecret: "whsec_walks",
  publishableKey: "pk_test_walks",
  capabilities: [
    { currency: "GBP", presentation: "hosted" },
    { currency: "GBP", presentation: "embedded" },
    { currency: "EUR", presentation: "hosted" },
  ],
  enableRefunds: true,
} satisfies Parameters<typeof stripeProvider>[0];
const purchase: PaymentRequest = {
  checkoutId: "checkout_audio",
  title: "Harbour Loop",
  presentation: "hosted",
  createdAt: Date.now(),
  expiresAt: Date.now() + 2_100_000,
  amount: 750,
  currency: "GBP",
  returnUrl: "https://walks.example/checkout?purchase=audio",
};
const open = {
  id: "cs_test_walks",
  object: "checkout.session",
  mode: "payment",
  ui_mode: "hosted_page",
  livemode: false,
  client_reference_id: "checkout_audio",
  amount_total: 750,
  currency: "gbp",
  payment_status: "unpaid",
  status: "open",
  payment_intent: null,
  url: "https://checkout.stripe.com/c/pay/cs_test_walks",
};
const complete = {
  ...open,
  payment_status: "paid",
  payment_intent: "pi_walks",
  status: "complete",
  url: null,
};
const captured = {
  id: "pi_walks",
  object: "payment_intent",
  status: "succeeded",
  livemode: false,
  amount: 750,
  amount_received: 750,
  currency: "gbp",
  metadata: { checkout_id: "checkout_audio" },
};
const sessionPath = "/v1/checkout/sessions/cs_test_walks";
const intentPath = "/v1/payment_intents/pi_walks";

function failure(status: number, type: string) {
  return Response.json({ error: { type, message: "Stripe said no" } }, { status });
}

function list(...data: object[]) {
  return Response.json({ object: "list", url: "/v1/checkout/sessions", has_more: false, data });
}

function testAccount() {
  const responses = new Map([
    ["/v1/account", Response.json({ object: "account", id: "acct_walks", charges_enabled: true })],
    [sessionPath, Response.json(open)],
    [intentPath, Response.json(captured)],
  ]);
  const submitted: Request[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    if (request.method === "POST") submitted.push(request);
    const response = responses.get(new URL(request.url).pathname);
    return response?.clone() ?? failure(404, "invalid_request_error");
  });
  return { provider: stripeProvider(config), responses, submitted };
}

afterEach(() => vi.unstubAllGlobals());

it("opens a single hosted checkout for the saved amount and returns to the original site", async () => {
  const { provider, responses, submitted } = testAccount();
  responses.set("/v1/checkout/sessions", Response.json(open));
  expect(await provider.start(purchase)).toEqual({
    id: "cs_test_walks",
    checkoutId: "checkout_audio",
    amount: 750,
    currency: "GBP",
    status: "open",
    action: { kind: "hosted", url: open.url },
  });
  const [request] = submitted;
  if (!request) throw new Error("Missing Stripe checkout request.");
  expect(request.headers.get("Idempotency-Key")).toBe("checkout_audio");
  expect(Object.fromEntries(new URLSearchParams(await request.text()))).toMatchObject({
    client_reference_id: "checkout_audio",
    expires_at: String(Math.floor(purchase.expiresAt / 1000)),
    mode: "payment",
    ui_mode: "hosted_page",
    cancel_url: purchase.returnUrl,
    success_url: purchase.returnUrl,
    "payment_intent_data[metadata][checkout_id]": "checkout_audio",
    "line_items[0][price_data][currency]": "gbp",
    "line_items[0][price_data][unit_amount]": "750",
    "line_items[0][price_data][product_data][name]": "Harbour Loop",
    "line_items[0][quantity]": "1",
  });
});

it("recovers a settled payment after a lost reply even when Stripe replays the original open session", async () => {
  const { responses, provider, submitted } = testAccount();
  responses.set(
    "/v1/checkout/sessions",
    new Response('{"id":"cs_test_walks","object":"checkout.ses'),
  );
  await expect(provider.start(purchase)).rejects.toThrow(
    /^Could not confirm the Stripe checkout\.$/u,
  );
  responses.set("/v1/checkout/sessions", Response.json(open));
  responses.set(sessionPath, Response.json(complete));
  expect(await provider.start(purchase)).toEqual({
    id: "cs_test_walks",
    checkoutId: "checkout_audio",
    amount: 750,
    currency: "GBP",
    status: "paid",
    paymentId: "pi_walks",
  });
  for (const request of submitted) {
    expect(request.headers.get("Idempotency-Key")).toBe("checkout_audio");
  }
});

it("uses the same Stripe idempotency key when callers race", async () => {
  const { provider, responses, submitted } = testAccount();
  responses.set("/v1/checkout/sessions", Response.json(open));
  const sessions = await Promise.all([provider.start(purchase), provider.start(purchase)]);
  expect(sessions).toEqual([
    expect.objectContaining({ id: "cs_test_walks" }),
    expect.objectContaining({ id: "cs_test_walks" }),
  ]);
  expect(new Set(submitted.map((request) => request.headers.get("Idempotency-Key")))).toEqual(
    new Set(["checkout_audio"]),
  );
});

it("reports an expired session as over unless a charge got through", async () => {
  const { provider, responses } = testAccount();
  const expired = { ...open, status: "expired", url: null };
  responses.set(sessionPath, Response.json(expired));
  expect((await provider.read(purchase, open.id)).status).toBe("expired");
  responses.set(sessionPath, Response.json({ ...expired, payment_intent: "pi_walks" }));
  for (const [status, outcome] of [
    ["canceled", "expired"],
    ["requires_payment_method", "expired"],
    ["requires_action", "expired"],
    ["processing", "pending"],
  ]) {
    responses.set(intentPath, Response.json({ ...captured, status, amount_received: 0 }));
    expect((await provider.read(purchase, open.id)).status).toBe(outcome);
  }
  responses.set(intentPath, Response.json(captured));
  expect((await provider.read(purchase, open.id)).status).toBe("pending");
});

it("ends a completed checkout when the bank rejects a delayed payment", async () => {
  const { provider, responses } = testAccount();
  responses.set(sessionPath, Response.json({ ...complete, payment_status: "unpaid" }));
  for (const [status, outcome] of [
    ["processing", "pending"],
    ["requires_action", "pending"],
    ["requires_payment_method", "expired"],
    ["canceled", "expired"],
  ]) {
    responses.set(intentPath, Response.json({ ...captured, status, amount_received: 0 }));
    expect((await provider.read(purchase, open.id)).status).toBe(outcome);
  }
});

it("keeps delayed settlement and partial capture pending without a second payment link", async () => {
  const { provider, responses } = testAccount();
  responses.set(sessionPath, Response.json({ ...complete, payment_status: "unpaid" }));
  responses.set(
    intentPath,
    Response.json({ ...captured, status: "processing", amount_received: 0 }),
  );
  const pending = await provider.read(purchase, open.id);
  expect(pending.status).toBe("pending");
  expect(pending).not.toHaveProperty("action");
  responses.set(sessionPath, Response.json(complete));
  responses.set(intentPath, Response.json({ ...captured, amount_received: 700 }));
  expect((await provider.read(purchase, open.id)).status).toBe("pending");
  responses.set(intentPath, Response.json(captured));
  expect(await provider.read(purchase, open.id)).toMatchObject({
    status: "paid",
    paymentId: "pi_walks",
  });
});

it.each([
  { currency: "usd" },
  { id: "pi_other" },
  { metadata: { checkout_id: "checkout_other" } },
  { livemode: true },
  { on_behalf_of: "acct_other" },
])("rejects a charge that does not match the checkout %j", async (mismatch) => {
  const { provider, responses } = testAccount();
  responses.set(sessionPath, Response.json(complete));
  responses.set(intentPath, Response.json({ ...captured, ...mismatch }));
  await expect(provider.read(purchase, open.id)).rejects.toThrow(/Stripe checkout/u);
});

it("rejects live credentials and prevents a different merchant from issuing the link", async () => {
  expect(() => stripeProvider({ ...config, secretKey: "sk_live_walks" })).toThrow(
    /test credentials/u,
  );
  expect(() => stripeProvider({ ...config, publishableKey: "pk_live_walks" })).toThrow(
    /test credentials/u,
  );
  const { provider, responses, submitted } = testAccount();
  responses.set("/v1/account", Response.json({ id: "acct_other", charges_enabled: true }));
  await expect(provider.start(purchase)).rejects.toThrow(/Stripe checkout/u);
  expect(submitted).toEqual([]);
});

async function signedNotice(overrides: {
  account?: string;
  livemode?: boolean;
  type?: string;
  data?: { object: typeof complete };
}) {
  const body = JSON.stringify({
    id: "evt_walks",
    object: "event",
    type: "checkout.session.async_payment_succeeded",
    data: { object: complete },
    livemode: false,
    ...overrides,
  });
  const signature = await Stripe.webhooks.generateTestHeaderStringAsync({
    payload: body,
    secret: config.webhookSecret,
    cryptoProvider: Stripe.createSubtleCryptoProvider(),
  });
  return { body, headers: new Headers({ "stripe-signature": signature }) };
}

it("authenticates the original webhook bytes and returns only a pointer, even on a success event", async () => {
  const { provider } = testAccount();
  const { body, headers } = await signedNotice({});
  expect(await provider.verify(body, headers)).toEqual({
    sessionId: "cs_test_walks",
    checkoutId: "checkout_audio",
  });
  expect(await provider.verify(body + " ", headers)).toBeNull();
});

it.each([{ account: "acct_other" }, { livemode: true }])(
  "ignores a valid signature outside the configured test account %j",
  async (scope) => {
    const { provider } = testAccount();
    const { body, headers } = await signedNotice(scope);
    expect(await provider.verify(body, headers)).toBeNull();
  },
);

it("only exposes the publishable key and Checkout client secret for embedded checkout", async () => {
  const { provider, responses, submitted } = testAccount();
  const embedded = {
    ...open,
    ui_mode: "embedded_page",
    client_secret: "cs_test_walks_secret_123",
    url: null,
  };
  responses.set("/v1/checkout/sessions", Response.json(embedded));
  responses.set(sessionPath, Response.json(embedded));
  const session = await provider.start({ ...purchase, presentation: "embedded" });
  expect(session).toEqual({
    id: "cs_test_walks",
    checkoutId: "checkout_audio",
    amount: 750,
    currency: "GBP",
    status: "open",
    action: {
      kind: "embedded",
      provider: "stripe",
      publishableKey: "pk_test_walks",
      clientSecret: "cs_test_walks_secret_123",
    },
  });
  const [request] = submitted;
  if (!request) throw new Error("Missing Stripe checkout request.");
  const fields = new URLSearchParams(await request.text());
  expect(fields.get("ui_mode")).toBe("embedded_page");
  expect(fields.get("return_url")).toBe(purchase.returnUrl);
  expect(fields.has("success_url")).toBe(false);
  expect(fields.has("cancel_url")).toBe(false);
});

it("does not issue a checkout when the account lacks that currency and presentation together", async () => {
  const { provider, submitted } = testAccount();
  expect(await provider.start({ ...purchase, currency: "EUR", presentation: "embedded" })).toEqual({
    status: "rejected",
  });
  expect(submitted).toEqual([]);
});

it("declines a new session for an account with charges disabled but still reads an earlier sale", async () => {
  const { provider, responses, submitted } = testAccount();
  responses.set(
    "/v1/account",
    Response.json({ object: "account", id: "acct_walks", charges_enabled: false }),
  );
  expect(await provider.start(purchase)).toEqual({ status: "rejected" });
  expect(submitted).toEqual([]);
  responses.set(sessionPath, Response.json(complete));
  expect((await provider.read(purchase, open.id)).status).toBe("paid");
});

it("never replays a create after Stripe can have forgotten its key", async () => {
  const { provider, submitted } = testAccount();
  const old = { ...purchase, createdAt: Date.now() - 86_400_000 };
  await expect(provider.start(old)).rejects.toThrow(/Stripe checkout/u);
  expect(submitted).toEqual([]);
});

it.each([
  { client_reference_id: "checkout_elsewhere" },
  { amount_total: 749 },
  { currency: "inr" },
  { ui_mode: "embedded_page" },
  { livemode: true },
  { url: "javascript:alert(1)" },
])("rejects an open session that disagrees with the saved checkout %j", async (mismatch) => {
  const { provider, responses } = testAccount();
  responses.set(sessionPath, Response.json({ ...open, ...mismatch }));
  await expect(provider.read(purchase, open.id)).rejects.toThrow(/Stripe checkout/u);
});

it("rechecks the server record for duplicate and late notices of the same payment", async () => {
  const { provider, responses } = testAccount();
  const paid = await signedNotice({});
  const earlier = await signedNotice({
    type: "checkout.session.completed",
    data: { object: { ...complete, payment_status: "unpaid" } },
  });
  responses.set(sessionPath, Response.json(complete));
  for (const { body, headers } of [paid, paid, earlier]) {
    const notice = await provider.verify(body, headers);
    if (!notice || !("sessionId" in notice)) throw new Error("Missing verified notice.");
    expect(await provider.read(purchase, notice.sessionId)).toMatchObject({
      status: "paid",
      paymentId: "pi_walks",
    });
  }
});

const refund: RefundRequest = {
  payment: {
    id: "cs_test_walks",
    checkoutId: "checkout_audio",
    amount: 750,
    currency: "GBP",
    status: "paid",
    paymentId: "pi_walks",
  },
  reference: "walk-refund-1",
  amount: 250,
  createdAt: Date.now(),
};
const pendingRefund = {
  id: "re_walks",
  object: "refund",
  payment_intent: "pi_walks",
  amount: 250,
  currency: "gbp",
  status: "pending",
  metadata: { checkout_id: "checkout_audio", refund_reference: "walk-refund-1" },
};

it("retries a refund by its own reference and reconciles Stripe's current refund status", async () => {
  const { provider, responses, submitted } = testAccount();
  const { refunds } = provider;
  if (!refunds) throw new Error("Missing Stripe refunds.");
  responses.set("/v1/refunds", Response.json(pendingRefund));
  responses.set("/v1/refunds/re_walks", Response.json(pendingRefund));
  expect(await refunds.start(refund)).toEqual({
    id: "re_walks",
    paymentId: "pi_walks",
    amount: 250,
    currency: "GBP",
    status: "pending",
  });
  const [request] = submitted;
  if (!request) throw new Error("Missing Stripe refund request.");
  expect(request.headers.get("Idempotency-Key")).toBe("refund:walk-refund-1");
  expect(Object.fromEntries(new URLSearchParams(await request.text()))).toMatchObject({
    amount: "250",
    payment_intent: "pi_walks",
    "metadata[checkout_id]": "checkout_audio",
    "metadata[refund_reference]": "walk-refund-1",
  });
  responses.set("/v1/refunds/re_walks", Response.json({ ...pendingRefund, status: "succeeded" }));
  expect((await refunds.start(refund)).status).toBe("succeeded");
});

it.each([
  { amount: 749 },
  { currency: "usd" },
  { payment_intent: "pi_other" },
  { metadata: { refund_reference: "unrelated" } },
  { id: "re_other" },
])("rejects a mismatched refund %j", async (mismatch) => {
  const { provider, responses } = testAccount();
  if (!provider.refunds) throw new Error("Missing Stripe refunds.");
  responses.set("/v1/refunds", Response.json(pendingRefund));
  responses.set(
    "/v1/refunds/re_walks",
    Response.json({ ...pendingRefund, status: "succeeded", ...mismatch }),
  );
  await expect(provider.refunds.start(refund)).rejects.toThrow(/Stripe checkout/u);
});

it("does not refund a different checkout or replay an old refund", async () => {
  const { provider, responses, submitted } = testAccount();
  if (!provider.refunds) throw new Error("Missing Stripe refunds.");
  await expect(
    provider.refunds.start({ ...refund, createdAt: Date.now() - 86_400_000 }),
  ).rejects.toThrow(/Stripe checkout/u);
  responses.set(intentPath, Response.json({ ...captured, metadata: { checkout_id: "wrong" } }));
  await expect(provider.refunds.start(refund)).rejects.toThrow(/Stripe checkout/u);
  expect(submitted).toEqual([]);
});

it("lets staff ask again for an old refund that Stripe never received", async () => {
  const { provider, responses, submitted } = testAccount();
  if (!provider.refunds) throw new Error("Missing Stripe refunds.");
  responses.set("/v1/refunds", list({ ...pendingRefund, metadata: { refund_reference: "other" } }));
  const old = { ...refund, createdAt: Date.now() - 86_400_000 };
  expect(await provider.refunds.start(old)).toEqual({ status: "rejected" });
  expect(submitted).toEqual([]);
});

it("does not advertise refunds without explicit account support", () => {
  expect(stripeProvider({ ...config, enableRefunds: false }).refunds).toBeUndefined();
});

it("finds a lost refund by reference after Stripe's idempotency window without issuing another refund", async () => {
  const { provider, responses, submitted } = testAccount();
  if (!provider.refunds) throw new Error("Missing Stripe refunds.");
  const settled = { ...pendingRefund, status: "succeeded" };
  responses.set(
    "/v1/refunds",
    Response.json({
      object: "list",
      has_more: false,
      url: "/v1/refunds",
      data: [{ ...settled, id: "re_other", metadata: { refund_reference: "different" } }, settled],
    }),
  );
  responses.set("/v1/refunds/re_walks", Response.json(settled));
  expect(await provider.refunds.start({ ...refund, createdAt: Date.now() - 86_400_000 })).toEqual({
    id: "re_walks",
    paymentId: "pi_walks",
    amount: 250,
    currency: "GBP",
    status: "succeeded",
  });
  expect(submitted).toEqual([]);
});

it("tells a refusal from an unanswered request, for checkouts and refunds alike", async () => {
  const { provider, responses } = testAccount();
  const { refunds } = provider;
  if (!refunds) throw new Error("Missing Stripe refunds.");
  for (const [status, type] of [
    [400, "invalid_request_error"],
    [402, "card_error"],
  ] as const) {
    responses.set("/v1/checkout/sessions", failure(status, type));
    expect(await provider.start(purchase)).toEqual({ status: "rejected" });
    responses.set("/v1/refunds", failure(status, type));
    expect(await refunds.start(refund)).toEqual({ status: "rejected" });
  }
  for (const [status, type] of [
    [400, "idempotency_error"],
    [401, "authentication_error"],
    [409, "idempotency_error"],
    [429, "rate_limit_error"],
    [500, "api_error"],
  ] as const) {
    responses.set("/v1/checkout/sessions", failure(status, type));
    await expect(provider.start(purchase)).rejects.toThrow(/Stripe checkout/u);
    responses.set("/v1/refunds", failure(status, type));
    await expect(refunds.start(refund)).rejects.toThrow(/Stripe checkout/u);
  }
});

it.each(["requires_payment_method", "requires_confirmation", "requires_action"])(
  "keeps the payment link while the buyer is at %s",
  async (status) => {
    const { provider, responses } = testAccount();
    responses.set(sessionPath, Response.json({ ...open, payment_intent: "pi_walks" }));
    responses.set(intentPath, Response.json({ ...captured, status, amount_received: 0 }));
    expect(await provider.read(purchase, open.id)).toMatchObject({
      status: "open",
      action: { kind: "hosted", url: open.url },
    });
  },
);

it("expires an open session, and reports the payment when the buyer was first", async () => {
  const { provider, responses, submitted } = testAccount();
  const expired = { ...open, status: "expired", url: null };
  responses.set(sessionPath + "/expire", Response.json(expired));
  responses.set(sessionPath, Response.json(expired));
  expect((await provider.expire(purchase, open.id)).status).toBe("expired");
  expect(submitted.map(({ url }) => new URL(url).pathname)).toEqual([sessionPath + "/expire"]);

  responses.set(sessionPath + "/expire", failure(400, "invalid_request_error"));
  responses.set(sessionPath, Response.json(complete));
  expect(await provider.expire(purchase, open.id)).toMatchObject({
    status: "paid",
    paymentId: "pi_walks",
  });
  responses.set(sessionPath + "/expire", failure(500, "api_error"));
  await expect(provider.expire(purchase, open.id)).rejects.toThrow(/Stripe checkout/u);
});

it("finds a session by checkout ID among the account's sessions without creating one", async () => {
  const { provider, responses, submitted } = testAccount();
  responses.set(
    "/v1/checkout/sessions",
    list({ ...open, id: "cs_test_other", client_reference_id: "other" }),
  );
  expect(await provider.find(purchase)).toBeNull();
  responses.set(
    "/v1/checkout/sessions",
    list({ ...open, id: "cs_test_other", client_reference_id: "other" }, complete),
  );
  responses.set(sessionPath, Response.json(complete));
  expect(await provider.find(purchase)).toMatchObject({ id: "cs_test_walks", status: "paid" });
  expect(submitted).toEqual([]);
});

it("rejects stale Stripe signatures even for a genuine event body", async () => {
  const { provider } = testAccount();
  const { body } = await signedNotice({});
  const signature = await Stripe.webhooks.generateTestHeaderStringAsync({
    payload: body,
    secret: config.webhookSecret,
    timestamp: Math.floor(Date.now() / 1000) - 360,
    cryptoProvider: Stripe.createSubtleCryptoProvider(),
  });
  expect(await provider.verify(body, new Headers({ "stripe-signature": signature }))).toBeNull();
});

it("never forwards a malformed embedded action to the browser", async () => {
  const { provider, responses } = testAccount();
  responses.set(
    sessionPath,
    Response.json({
      ...open,
      ui_mode: "embedded_page",
      url: null,
      client_secret: { private: "redacted" },
    }),
  );
  await expect(provider.read({ ...purchase, presentation: "embedded" }, open.id)).rejects.toThrow(
    /Stripe checkout/u,
  );
});

it("lists every refund and dispute of a payment, whoever started it", async () => {
  const { provider, responses } = testAccount();
  responses.set(
    "/v1/refunds",
    list(
      { ...pendingRefund, status: "succeeded" },
      { ...pendingRefund, id: "re_dashboard", metadata: {} },
    ),
  );
  const dispute = { id: "dp_walks", object: "dispute", amount: 750, currency: "gbp" };
  for (const [status, outcome] of [
    ["needs_response", "pending"],
    ["under_review", "pending"],
    ["lost", "succeeded"],
    ["won", "failed"],
  ] as const) {
    responses.set("/v1/disputes", list({ ...dispute, status }));
    expect(await provider.reversals(purchase, "pi_walks")).toEqual([
      {
        id: "re_walks",
        kind: "refund",
        reference: "walk-refund-1",
        amount: 250,
        status: "succeeded",
      },
      { id: "re_dashboard", kind: "refund", reference: null, amount: 250, status: "pending" },
      { id: "dp_walks", kind: "dispute", reference: null, amount: 750, status: outcome },
    ]);
  }
  responses.set("/v1/refunds", list());
  responses.set("/v1/disputes", list({ ...dispute, status: "warning_needs_response" }));
  expect(await provider.reversals(purchase, "pi_walks")).toEqual([]);
  responses.set("/v1/disputes", list({ ...dispute, status: "lost", currency: "usd" }));
  await expect(provider.reversals(purchase, "pi_walks")).rejects.toThrow(/Stripe checkout/u);
});

it.each([
  "refund.created",
  "refund.updated",
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.closed",
])("points a %s event at the payment to read again", async (type) => {
  const { provider } = testAccount();
  const { body, headers } = await signedNotice({ type });
  expect(await provider.verify(body, headers)).toEqual({ paymentId: "pi_walks" });
});
