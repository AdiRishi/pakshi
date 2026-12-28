import type { Charge, SavedMethod, Webhook } from "@repo/payments/provider";
import { checkoutOf, Connection, now, providerCases } from "@repo/payments/provider-cases";
import * as Redacted from "effect/Redacted";
import { expect, it } from "vitest";

import { make } from "../../src/index.ts";
import {
  account,
  key,
  type Notified,
  PretendStripe,
  signed,
  webhookSecret,
} from "../pretend-stripe.ts";

const withKey = (secretKey: string, webhook: string | null = webhookSecret) =>
  make({
    STRIPE_ACCOUNT: Redacted.make(account),
    STRIPE_SECRET_KEY: Redacted.make(secretKey),
    STRIPE_WEBHOOK_SECRET: webhook === null ? null : Redacted.make(webhook),
  });

providerCases(
  () => ({
    provider: withKey(key),
    withWrongKey: withKey("wrong-key"),
    company: new PretendStripe(),
  }),
  {
    currency: "GBP",
    // From https://docs.stripe.com/currencies#special-cases and the lists around it.
    amounts: [
      { currency: "GBP", minorUnits: 6600, asked: "6600" },
      { currency: "AUD", minorUnits: 11000, asked: "11000" },
      { currency: "USD", minorUnits: 11055, asked: "11055" },
      { currency: "JPY", minorUnits: 500, asked: "500" },
      { currency: "ISK", minorUnits: 5, asked: "500" },
      { currency: "UGX", minorUnits: 5, asked: "500" },
      { currency: "HUF", minorUnits: 50_000, asked: "50000" },
      { currency: "KWD", minorUnits: 1230, asked: "1230" },
    ],
  },
);

it("counts test keys as an account of their own", () => {
  expect(withKey("rk_live_x").account).toBe(account);
  expect(withKey("rk_test_x").account).toBe(`test:${account}`);
});

const agreement = {
  every: "month",
  amount: { minorUnits: 1200, currency: "GBP" },
  most: { minorUnits: 1500, currency: "GBP" },
  description: "Choir membership, £12 a month",
} as const;

/** A buyer who has paid once and agreed to more. */
async function member() {
  const stripe = new PretendStripe();
  const provider = withKey(key);
  const { run, fail } = new Connection(stripe);
  const checkout = checkoutOf("GBP", { agreement });
  await run(provider.open(checkout));
  stripe.pay(checkout.id);
  const standing = await run(provider.look(checkout));
  if (standing?.state !== "paid" || !standing.method) throw new Error("The card was not saved.");
  return { stripe, provider, run, fail, payment: standing.reference, method: standing.method };
}
const chargeOf = (method: SavedMethod): Charge => ({
  id: crypto.randomUUID(),
  amount: agreement.amount,
  description: agreement.description,
  method,
  buyer: { email: "asha@home.example", name: "Asha Rao" },
});

it("shows the buyer everything in the basket", async () => {
  const stripe = new PretendStripe();
  await new Connection(stripe).run(withKey(key).open(checkoutOf("GBP")));
  const form = stripe.sessions[0]?.form;
  expect(form?.get("line_items[0][price_data][product_data][name]")).toBe("Printed map");
  expect(form?.get("line_items[0][price_data][unit_amount]")).toBe("1750");
  expect(form?.get("line_items[1][price_data][product_data][name]")).toBe("Postage");
  expect(form?.get("line_items[1][price_data][unit_amount]")).toBe("250");
});

it("takes the right sum for a basket with a discount, which Stripe has no line for", async () => {
  const stripe = new PretendStripe();
  const checkout = checkoutOf("GBP", {
    lines: [
      { title: "Printed map", amount: { minorUnits: 2500, currency: "GBP" } },
      { title: "Voucher", amount: { minorUnits: -500, currency: "GBP" } },
    ],
  });
  await new Connection(stripe).run(withKey(key).open(checkout));
  expect(stripe.amountOf(checkout.id)).toBe("2000");
});

it("reports the amount actually captured and rejects a different checkout's session", async () => {
  const company = new PretendStripe();
  const { run, fail } = new Connection(company);
  const provider = withKey(key);
  const checkout = checkoutOf("GBP");
  const { reference } = await run(provider.open(checkout));
  company.pay(checkout.id);
  company.intents[0]!.amount_received = 1300;
  expect(await run(provider.look({ ...checkout, reference }))).toMatchObject({
    state: "paid",
    amount: { minorUnits: 1300, currency: "GBP" },
  });
  expect(await fail(provider.look(checkoutOf("GBP", { reference })))).toMatchObject({
    _tag: "ProviderUnclear",
  });
});

it("charges the saved card once, also when it is asked again after Stripe forgot the name", async () => {
  const { stripe, provider, run, method } = await member();
  expect(method.label).toBe("Visa 4242");
  const charge = chargeOf(method);
  expect(await run(provider.lookCharge(charge))).toBeNull();
  const paid = await run(provider.charge(charge));
  expect(paid).toMatchObject({ state: "paid", method });
  stripe.answered.clear();
  expect(await run(provider.charge(charge))).toEqual(paid);
  expect(await run(provider.lookCharge(charge))).toEqual(paid);
  expect(stripe.intents.filter(({ amount }) => amount === 1200)).toHaveLength(1);
});

it("gives Stripe the address that the buyer has now, for its receipts", async () => {
  const { stripe, provider, run, method } = await member();
  await run(
    provider.charge({ ...chargeOf(method), buyer: { email: "new@home.example", name: null } }),
  );
  expect([...stripe.emails]).toEqual([["cus_1", "new@home.example"]]);
});

it.each([
  ["insufficient_funds", "failed"],
  ["authentication_required", "needs_buyer"],
  ["revocation_of_all_authorizations", "revoked"],
])("tells a declined card (%s) from an agreement that is over", async (code, state) => {
  const { stripe, provider, run, method } = await member();
  stripe.declineCode = code;
  const charge = chargeOf(method);
  expect(await run(provider.charge(charge))).toMatchObject({ state });
  expect(await run(provider.lookCharge(charge))).toMatchObject({ state });
});

it("recovers the same partial refund after key expiry and tracks a later bank refusal", async () => {
  const { stripe, provider, run, fail, payment } = await member();
  const refund = { id: crypto.randomUUID(), payment, amount: { minorUnits: 500, currency: "GBP" } };
  expect(await run(provider.refund(refund))).toEqual({
    state: "done",
    amount: refund.amount,
    at: now,
  });
  stripe.answered.clear();
  expect(await run(provider.refund(refund))).toEqual({
    state: "done",
    amount: refund.amount,
    at: now,
  });
  expect(stripe.refunds).toHaveLength(1);
  const tooMuch = { ...refund, id: "another", amount: { minorUnits: 1600, currency: "GBP" } };
  expect(await fail(provider.refund(tooMuch))).toMatchObject({ _tag: "ProviderRefused" });

  stripe.refunds[0]!.status = "pending";
  expect(await run(provider.lookRefund(refund))).toEqual({ state: "processing" });
  stripe.refunds[0]!.status = "failed";
  expect(await run(provider.lookRefund(refund))).toMatchObject({ state: "failed" });
  expect(await run(provider.takenBack(payment))).toEqual([]);
});

it("keeps each dashboard refund and bank dispute across pages", async () => {
  const { stripe, provider, run, payment } = await member();
  stripe.pageSize = 2;
  const created = now.getTime() / 1000;
  const more = { payment_intent: payment, amount: 300, currency: "gbp", created };
  stripe.refunds.push({ ...more, id: "re_dashboard", status: "succeeded", metadata: {} });
  for (const status of ["needs_response", "won", "lost", "warning_needs_response"])
    stripe.disputes.push({ ...more, id: `du_${status}`, status });
  const taken = await run(provider.takenBack(payment));
  expect(
    taken
      .toSorted((a, b) => a.id.localeCompare(b.id))
      .map(({ id, why, amount, decided }) => [id, why, amount.minorUnits, decided]),
  ).toEqual([
    ["du_lost", "dispute", 300, "lost"],
    ["du_needs_response", "dispute", 300, null],
    ["du_won", "dispute", 300, "won"],
    ["re_dashboard", "refund", 300, null],
  ]);
});

it("reads who a notice is about, and doesn't take an old one again", async () => {
  const provider = withKey(key);
  const { run, fail } = new Connection(new PretendStripe());
  const about = async (object: Notified) => run(provider.readNotice(await signed(object)));
  expect(await about({ metadata: { pakshi_charge: "c1" } })).toEqual({ id: "c1" });
  expect(await about({ metadata: { pakshi_refund: "r1" }, payment_intent: "pi_1" })).toEqual({
    id: "r1",
  });
  expect(await about({ metadata: {}, payment_intent: "pi_1" })).toEqual({
    reference: "pi_1",
  });
  expect(await about({ id: "cus_1" })).toBeNull();
  const old = await signed({}, now.getTime() / 1000 - 600);
  expect(await fail(provider.readNotice(old))).toMatchObject({ _tag: "NoticeForged" });
});

it("recovers a webhook when Stripe created it but the signing secret was lost", async () => {
  const stripe = new PretendStripe();
  const { webhooks } = withKey(key, null);
  const url = "https://walks.example/notices";
  const connection = new Connection(stripe);
  stripe.omitWebhookSecret = true;
  expect(await connection.fail(webhooks.connect(url, null))).toMatchObject({
    _tag: "ProviderUnclear",
  });
  stripe.omitWebhookSecret = false;
  const recovered = await connection.run(webhooks.connect(url, null));
  expect([...stripe.webhooks.values()]).toMatchObject([{ id: recovered?.id, url }]);
  expect(recovered && Redacted.value(recovered.secret)).toBe(`whsec_${recovered?.id}`);
});

it("has one webhook for a site, also after its address changed, and takes it away again", async () => {
  const stripe = new PretendStripe();
  const { run } = new Connection(stripe);
  const { webhooks } = withKey(key, null);
  const connect = async (to: string, last: Webhook | null) => {
    const made = await run(webhooks.connect(to, last));
    if (!made) throw new Error("Pakshi didn't tell Stripe where to send its notices.");
    return made;
  };
  const urls = () => [...stripe.webhooks.values()].map(({ url }) => url);
  const theirs = "https://other.example/pakshi/webhooks/stripe";
  await connect(theirs, null);

  const first = await connect("https://walks.workers.dev/notices", null);
  const url = "https://walks.example/notices";
  stripe.webhooks.set("we_owner", {
    id: "we_owner",
    url,
    status: "enabled",
    description: "Accounting",
    api_version: "2025-10-29.clover",
  });
  const moved = await connect(url, first);
  expect(urls()).toEqual([theirs, url, url]);
  // Stripe never tells the secret again, so losing it here would lose every notice.
  expect(Redacted.value(moved.secret)).toBe(Redacted.value(first.secret));

  // An older database has forgotten it.
  const { id } = await connect(url, null);
  expect(urls()).toEqual([theirs, url, url]);
  await run(webhooks.disconnect(id));
  await run(webhooks.disconnect(id));
  expect(urls()).toEqual([theirs, url]);
  expect(stripe.webhooks.has("we_owner")).toBe(true);
});

it("says what was in each payout that Stripe made by itself", async () => {
  const company = new PretendStripe();
  const connection = new Connection(company);
  const arrives = Date.parse("2026-12-23T00:00:00Z") / 1000;
  company.pageSize = 2;
  const paid = {
    status: "paid",
    reconciliation_status: "completed",
    arrival_date: arrives,
    automatic: true,
  };
  const line = { currency: "gbp", description: null, fee: 0 };
  company.payouts.push(
    {
      payout: { ...paid, id: "po_1" },
      had: [
        {
          ...line,
          id: "txn_1",
          type: "charge",
          amount: 5000,
          fee: 95,
          source: { id: "ch_1", object: "charge", payment_intent: "pi_1", metadata: {} },
        },
        {
          ...line,
          id: "txn_2",
          type: "refund",
          amount: -2000,
          source: {
            id: "re_1",
            object: "refund",
            payment_intent: "pi_1",
            metadata: { pakshi_refund: "ours" },
          },
        },
        {
          ...line,
          id: "txn_3",
          type: "stripe_fee",
          amount: -150,
          description: "Billing",
          source: null,
        },
        {
          ...line,
          id: "txn_4",
          type: "payout",
          amount: -2755,
          source: { id: "po_1", object: "payout", metadata: {} },
        },
      ],
    },
    { payout: { ...paid, id: "po_2", automatic: false }, had: [{ id: "ignored" }] },
    {
      payout: { ...paid, id: "po_never", status: "failed", amount: 700, currency: "gbp" },
      had: [{ id: "ignored" }],
    },
    {
      payout: {
        ...paid,
        id: "po_manual",
        automatic: false,
        status: "failed",
        amount: 800,
        currency: "gbp",
      },
      had: [{ id: "ignored" }],
    },
  );
  const { payouts } = withKey(key);
  expect(payouts).not.toBeNull();
  if (!payouts) return;
  const since = new Date("2026-12-20");
  const { settled, failed } = await connection.run(payouts({ since, beyond: since }));
  expect(failed).toMatchObject([{ id: "po_never", paidOutAt: "2026-12-23", at: null }]);
  const payout = { id: "po_1", at: "2026-12-23" };
  expect(settled).toMatchObject([
    {
      kind: "payment",
      payment: "pi_1",
      refund: null,
      amount: { minorUnits: 5000 },
      fee: 95,
      payout,
    },
    { kind: "back", payment: "pi_1", refund: "ours", amount: { minorUnits: -2000 }, payout },
    { kind: "other", payment: null, title: "Billing", amount: { minorUnits: -150 }, payout },
  ]);
  // They add up to what the bank got.
  expect(settled.reduce((sum, { amount, fee }) => sum + amount.minorUnits - fee, 0)).toBe(2755);
});

it("reports a payout that the bank returned after Stripe had called it paid", async () => {
  const company = new PretendStripe();
  const connection = new Connection(company);
  const { payouts } = withKey(key);
  if (!payouts) throw new Error("Stripe can say what it paid out.");
  const payout = {
    id: "po_1",
    status: "paid",
    reconciliation_status: "completed",
    arrival_date: Date.parse("2026-12-09T00:00:00Z") / 1000,
    automatic: true,
  };
  const charge = { id: "ch_1", object: "charge", payment_intent: "pi_1", metadata: {} };
  const txn = { id: "txn_1", type: "charge", amount: 5000, fee: 95, currency: "gbp" };
  company.payouts.push({ payout, had: [{ ...txn, description: null, source: charge }] });
  const first = new Date("2026-12-08");
  expect(await connection.run(payouts({ since: first, beyond: first }))).toMatchObject({
    settled: [{ payment: "pi_1", payout: { id: "po_1" } }],
    failed: [],
  });

  const said = "The bank account has been closed.";
  Object.assign(payout, {
    status: "failed",
    amount: 4905,
    currency: "gbp",
    failure_message: said,
    failure_balance_transaction: { created: Date.parse("2026-12-16T08:00:00Z") / 1000 },
  });
  // By now Pakshi only asks for what arrived in the last days.
  const later = new Date("2026-12-22");
  expect(await connection.run(payouts({ since: later, beyond: later }))).toMatchObject({
    settled: [],
    failed: [
      {
        id: "po_1",
        amount: { minorUnits: 4905, currency: "GBP" },
        paidOutAt: "2026-12-09",
        at: new Date("2026-12-16T08:00:00Z"),
        said,
      },
    ],
  });
});

it("gets further with each reading, however many payouts there are a day", async () => {
  const company = new PretendStripe();
  const connection = new Connection(company);
  company.pageSize = 4;
  const since = new Date("2026-12-18");
  for (let number = 0; number < 18; number += 1)
    company.payouts.push({
      payout: {
        id: `po_${number}`,
        arrival_date: since.getTime() / 1000 + Math.floor(number / 3) * 86400,
        automatic: true,
        status: "paid",
        reconciliation_status: "completed",
      },
      had: [
        {
          id: `txn_${number}`,
          currency: "gbp",
          description: null,
          fee: 0,
          type: "adjustment",
          amount: 100,
          source: null,
        },
      ],
    });
  const { payouts } = withKey(key);
  if (!payouts) throw new Error("Stripe can say what it paid out.");
  const first = await connection.run(payouts({ since, beyond: since }));
  const next = await connection.run(payouts({ since: first.until, beyond: first.until }));
  expect(next.until).toEqual(now);
  const movements = new Set([...first.settled, ...next.settled].map(({ id }) => id));
  expect(movements.size).toBe(18);
  expect(next.settled.map(({ id }) => id)).not.toContain("txn_0");
});

it("keeps a payout unresolved until Stripe has reconciled its transactions", async () => {
  const company = new PretendStripe();
  const since = new Date("2026-12-18");
  company.payouts.push({
    payout: {
      id: "po_wait",
      arrival_date: since.getTime() / 1000,
      automatic: true,
      status: "paid",
      reconciliation_status: "in_progress",
    },
    had: [],
  });
  const { payouts } = withKey(key);
  if (!payouts) throw new Error("Expected payouts");
  expect(await new Connection(company).fail(payouts({ since, beyond: since }))).toMatchObject({
    _tag: "ProviderUnclear",
  });
});

it("preserves the quoted time in Stripe history even beside malformed metadata", async () => {
  const company = new PretendStripe();
  const { run } = new Connection(company);
  const provider = withKey(key);
  if (!provider.history) throw new Error("Expected Stripe payment history");
  const quotedAt = Date.parse("2026-12-25T09:45:00.123Z");
  const valid = checkoutOf("GBP", { quotedAt });
  const other = checkoutOf("GBP");
  for (const checkout of [valid, other]) {
    await run(provider.open(checkout));
    company.pay(checkout.id);
  }
  const session = company.sessions[1];
  if (!session) throw new Error("Missing second session");
  session.metadata["pakshi_quoted_at"] = "invalid";
  const { paid } = await run(provider.history(now));
  expect(paid.find(({ id }) => id === valid.id)?.quotedAt).toBe(quotedAt);
  expect(paid.find(({ id }) => id === other.id)).toMatchObject({ amount: other.amount });
  expect(paid.find(({ id }) => id === other.id)?.quotedAt).toBeUndefined();
});

async function membership() {
  const { stripe, provider, method } = await member();
  const connection = new Connection(stripe);
  const schedules = provider.schedules;
  if (!schedules) throw new Error("Expected Stripe Billing");
  const firstDue = new Date("2027-01-25T10:00:00.234Z");
  const schedule = { ...agreement, id: "choir-1", method, firstDue, timeZone: "UTC" };
  const query = { id: schedule.id, method, due: firstDue, reference: null };
  return { stripe, connection, schedules, schedule, query };
}

it("recovers the same Stripe subscription after losing the reply and the idempotency key", async () => {
  const { stripe, connection, schedules, schedule, query } = await membership();
  expect(schedules.supports(schedule)).toBe(true);
  expect(schedules.supports({ ...schedule, amount: { currency: "INR", minorUnits: 150000 } })).toBe(
    false,
  );
  expect(await connection.run(schedules.read(query))).toBeNull();
  stripe.loseSubscriptionReply = true;
  expect(await connection.fail(schedules.start(schedule))).toMatchObject({
    _tag: "ProviderUnclear",
  });
  stripe.loseSubscriptionReply = false;
  stripe.answered.clear();
  const [sub] = stripe.subscriptions;
  if (!sub) throw new Error("Missing subscription at Stripe");
  expect(Object.fromEntries(sub.form)).toMatchObject({
    customer: "cus_1",
    default_payment_method: "pm_1",
    trial_end: String(Date.parse("2027-01-25T10:00:00Z") / 1000),
    "items[0][price_data][unit_amount]": "1200",
    "items[0][price_data][currency]": "gbp",
    "items[0][price_data][recurring][interval]": "month",
    "metadata[pakshi_subscription]": "choir-1",
  });
  expect(await connection.run(schedules.read(query))).toEqual({
    reference: sub.id,
    state: "active",
    payment: null,
  });
  expect(await connection.run(schedules.start(schedule))).toBe(sub.id);
  await connection.run(schedules.stop(sub.id));
  await connection.run(schedules.stop(sub.id));
  expect(await connection.run(schedules.read(query))).toEqual({
    reference: sub.id,
    state: "stopped",
    payment: null,
  });
  expect(await connection.run(schedules.start(schedule))).toBe(sub.id);
  expect(stripe.subscriptions).toHaveLength(1);
});

async function firstCycle() {
  const { stripe, connection, schedules, schedule, query } = await membership();
  const reference = await connection.run(schedules.start(schedule));
  const current = { ...query, reference };
  const starts = Date.parse("2027-01-25T10:00:00Z") / 1000;
  const until = Date.parse("2027-02-25T10:00:00Z") / 1000;
  const invoice = (id: string, start: number, end: number) => ({
    id,
    subscription: reference,
    status: "open",
    billing_reason: "subscription_cycle",
    currency: "gbp",
    amount_paid: 0,
    attempted: true,
    lines: {
      has_more: false,
      data: [
        {
          id: `il_${id}`,
          parent: {
            type: "subscription_item_details",
            subscription_item_details: { subscription: reference, proration: false },
          },
          period: { start, end },
        },
      ],
    },
  });
  const first = invoice("in_first", starts, until);
  return { stripe, connection, schedules, reference, current, first, invoice, starts, until };
}

it("stops watching a draft invoice when Stripe cancels the plan before collection", async () => {
  const { stripe, connection, schedules, reference, current, first } = await firstCycle();
  first.status = "draft";
  first.attempted = false;
  stripe.invoices.push(first);
  expect(await connection.run(schedules.read(current))).toMatchObject({
    state: "active",
    payment: { state: "processing" },
  });
  await connection.run(schedules.stop(reference));
  expect(await connection.run(schedules.read(current))).toEqual({
    reference,
    state: "stopped",
    payment: null,
  });
});

it.each([
  { location: "embedded in the invoice", pageSize: 100 },
  { location: "hidden behind other invoice lines", pageSize: 1 },
])("holds a stopped plan until staff void a mixed renewal $location", async ({ pageSize }) => {
  const { stripe, connection, schedules, reference, current, first, starts, until } =
    await firstCycle();
  stripe.pageSize = pageSize;
  const extras = ["book", "delivery"].map((item) => ({
    id: `il_${item}`,
    parent: { type: "invoice_item_details" },
    period: { start: starts - 3600, end: starts - 3600 },
  }));
  const mixed = { ...first, lines: { has_more: false, data: [...extras, ...first.lines.data] } };
  stripe.invoices.push(mixed);
  await connection.run(schedules.stop(reference));
  expect(mixed.status).toBe("open");
  expect(await connection.fail(schedules.read(current))).toMatchObject({ _tag: "ProviderUnclear" });
  expect(await connection.run(schedules.read({ ...current, due: new Date(until * 1000) }))).toEqual(
    {
      reference,
      state: "stopped",
      payment: null,
    },
  );
  mixed.status = "void";
  expect(await connection.run(schedules.read(current))).toEqual({
    reference,
    state: "stopped",
    payment: null,
  });
});

it("keeps a void mixed invoice unresolved while a debit is in flight or partially paid", async () => {
  const { stripe, connection, schedules, reference, current, first } = await firstCycle();
  first.status = "void";
  first.lines.has_more = true;
  stripe.invoices.push(first);
  await connection.run(schedules.stop(reference));
  stripe.invoicePayments.push({
    id: "inpay_pending",
    invoice: first.id,
    status: "open",
    amount_paid: null,
    currency: "gbp",
    payment: { payment_intent: "pi_pending" },
    status_transitions: { paid_at: null },
  });
  stripe.intents.push({
    ...stripe.intents[0]!,
    id: "pi_pending",
    status: "processing",
    amount_received: 0,
  });
  expect(await connection.run(schedules.read(current))).toMatchObject({
    state: "stopped",
    payment: { state: "processing" },
  });
  stripe.invoicePayments.length = 0;
  first.amount_paid = 400;
  expect(await connection.fail(schedules.read(current))).toMatchObject({ _tag: "ProviderUnclear" });
});

it.each(["open", "uncollectible"])(
  "closes only %s unpaid cycles on the cancelled Stripe plan",
  async (status) => {
    const { stripe, connection, schedules, reference, current, first, invoice, starts, until } =
      await firstCycle();
    first.status = status;
    const another = { ...first, id: "in_other", subscription: "sub_other" };
    const manual = { ...first, id: "in_manual", billing_reason: "manual" };
    const mixed = { ...first, id: "in_mixed", lines: { ...first.lines, has_more: true } };
    const partial = { ...first, id: "in_partial", amount_paid: 500 };
    const prorated = invoice("in_prorated", starts, until);
    prorated.status = status;
    prorated.lines.data[0]!.parent.subscription_item_details.proration = true;
    const paid = { ...first, id: "in_paid", status: "paid", amount_paid: 1200 };
    const next = invoice("in_next", until, until + 2419200);
    next.status = status;
    stripe.pageSize = 1;
    stripe.invoices.push(first, next, another, manual, mixed, partial, prorated, paid);
    await connection.run(schedules.stop(reference));
    expect(first.status).toBe("void");
    expect(next.status).toBe("void");
    for (const untouched of [another, manual, mixed, partial, prorated])
      expect(untouched.status).toBe(status);
    expect(paid.status).toBe("paid");
    expect(
      await connection.run(schedules.read({ ...current, due: new Date(starts * 1000) })),
    ).toEqual({ reference, state: "stopped", payment: null });
  },
);

it.each([
  { status: "open", attempted: true },
  { status: "uncollectible", attempted: false },
])(
  "recovers lost cancellation and void replies for an $status invoice",
  async ({ status, attempted }) => {
    const { stripe, connection, schedules, reference, current, first } = await firstCycle();
    stripe.invoices.push(first);
    first.status = status;
    first.attempted = attempted;
    stripe.loseCancellationReply = true;
    expect(await connection.fail(schedules.stop(reference))).toMatchObject({
      _tag: "ProviderUnclear",
    });
    expect(await connection.run(schedules.read(current))).toMatchObject({
      state: "stopped",
      payment: { state: "retrying" },
    });
    stripe.loseVoidReply = true;
    expect(await connection.fail(schedules.stop(reference))).toMatchObject({
      _tag: "ProviderUnclear",
    });
    expect(first.status).toBe("void");
    expect(await connection.run(schedules.read(current))).toEqual({
      reference,
      state: "stopped",
      payment: null,
    });
  },
);

it("returns a renewal paid while Stripe is closing its invoice", async () => {
  const { stripe, connection, schedules, reference, current, first, starts } = await firstCycle();
  stripe.invoices.push(first);
  stripe.beforeVoid = () => {
    first.status = "paid";
    first.amount_paid = 1200;
    stripe.invoicePayments.push({
      id: "inpay_race",
      invoice: first.id,
      status: "paid",
      amount_paid: 1200,
      currency: "gbp",
      payment: { payment_intent: "pi_race" },
      status_transitions: { paid_at: starts + 3600 },
    });
  };
  await connection.run(schedules.stop(reference));
  expect(await connection.run(schedules.read(current))).toMatchObject({
    state: "stopped",
    payment: { state: "paid", reference: "pi_race", amount: { currency: "GBP", minorUnits: 1200 } },
  });
});

it.each(["open", "uncollectible"])(
  "closes the %s invoice only after the debit in flight fails",
  async (status) => {
    const { stripe, connection, schedules, reference, current, first } = await firstCycle();
    first.status = status;
    stripe.invoices.push(first);
    stripe.invoicePayments.push({
      id: "inpay_pending",
      invoice: first.id,
      status: "open",
      amount_paid: null,
      currency: "gbp",
      payment: { payment_intent: "pi_pending" },
      status_transitions: { paid_at: null },
    });
    const intent = {
      ...stripe.intents[0]!,
      id: "pi_pending",
      status: "processing",
      amount_received: 0,
    };
    stripe.intents.push(intent);
    await connection.run(schedules.stop(reference));
    expect(first.status).toBe(status);
    intent.status = "requires_payment_method";
    expect(await connection.run(schedules.read(current))).toMatchObject({
      state: "stopped",
      payment: { state: "retrying" },
    });
    await connection.run(schedules.stop(reference));
    expect(first.status).toBe("void");
  },
);

it("finds the paid cycle after cancellation even when a newer invoice is retrying", async () => {
  const { stripe, connection, schedules, reference, current, first, invoice, starts, until } =
    await firstCycle();
  stripe.invoices.push(invoice("in_next", until, until + 2419200), first);
  stripe.pageSize = 1;
  expect(await connection.run(schedules.read(current))).toMatchObject({
    payment: { state: "retrying" },
  });
  stripe.invoicePayments.push({
    id: "inpay_processing",
    invoice: "in_first",
    status: "open",
    currency: "gbp",
    amount_paid: null,
    status_transitions: { paid_at: null },
    payment: { type: "payment_intent", payment_intent: "pi_renewal" },
  });
  stripe.intents.push({
    ...stripe.intents[0]!,
    id: "pi_renewal",
    status: "processing",
    amount_received: 0,
  });
  await connection.run(schedules.stop(reference));
  expect(await connection.run(schedules.read(current))).toMatchObject({
    state: "stopped",
    payment: { state: "processing" },
  });
  stripe.invoicePayments.length = 0;
  first.amount_paid = 400;
  expect(await connection.fail(schedules.read(current))).toMatchObject({ _tag: "ProviderUnclear" });
  first.status = "paid";
  first.amount_paid = 1200;
  expect(await connection.fail(schedules.read(current))).toMatchObject({ _tag: "ProviderUnclear" });
  stripe.invoicePayments.push({
    id: "inpay_1",
    invoice: "in_first",
    status: "paid",
    amount_paid: 1200,
    currency: "gbp",
    payment: { type: "payment_intent", payment_intent: "pi_renewal" },
    status_transitions: { paid_at: starts + 600 },
  });
  expect(await connection.run(schedules.read(current))).toEqual({
    reference,
    state: "stopped",
    payment: {
      state: "paid",
      reference: "pi_renewal",
      amount: { currency: "GBP", minorUnits: 1200 },
      starts: new Date("2027-01-25T10:00:00Z"),
      until: new Date("2027-02-25T10:00:00Z"),
      at: new Date("2027-01-25T10:10:00Z"),
    },
  });
  expect(await connection.fail(schedules.read({ ...current, id: "another" }))).toMatchObject({
    _tag: "ProviderUnclear",
  });
});

it("routes both Stripe subscription and invoice notices to the agreement", async () => {
  const { run } = new Connection(new PretendStripe());
  const metadata = { pakshi_subscription: "choir-1" };
  const provider = withKey(key);
  for (const object of [{ metadata }, { parent: { subscription_details: { metadata } } }])
    expect(await run(provider.readNotice(await signed(object)))).toEqual({ id: "choir-1" });
});

it("schedules a quarterly card renewal without taking a payment during setup", async () => {
  const stripe = new PretendStripe();
  const { run } = new Connection(stripe);
  const provider = withKey(key);
  const checkout = checkoutOf("GBP", {
    agreement: { ...agreement, every: "quarter" },
    amount: { minorUnits: 0, currency: "GBP" },
    lines: [],
  });
  await run(provider.open(checkout));
  stripe.pay(checkout.id);
  const standing = await run(provider.look(checkout));
  if (standing?.state !== "paid" || !standing.method || !provider.schedules)
    throw new Error("Expected a saved card.");
  expect(standing.amount).toEqual({ minorUnits: 0, currency: "GBP" });
  await run(
    provider.schedules.start({
      id: "choir-quarter",
      description: "Quarterly membership",
      every: "quarter",
      amount: agreement.amount,
      method: standing.method,
      firstDue: new Date("2027-03-25T10:00:00Z"),
      timeZone: "UTC",
    }),
  );
  expect(stripe.intents).toEqual([]);
  expect(Object.fromEntries(stripe.subscriptions[0]!.form)).toMatchObject({
    "items[0][price_data][recurring][interval]": "month",
    "items[0][price_data][recurring][interval_count]": "3",
    "payment_settings[payment_method_types][]": "card",
  });
});
