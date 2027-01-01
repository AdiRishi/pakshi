import type { Charge, MandateMethod, SavedMethod } from "@repo/payments/provider";
import { checkoutOf, Connection, now, providerCases } from "@repo/payments/provider-cases";
import * as Redacted from "effect/Redacted";
import { expect, it } from "vitest";

import { make } from "../../src/index.ts";
import {
  keyId,
  keySecret,
  type Payload,
  PretendRazorpay,
  signed,
  webhookSecret,
} from "../pretend-razorpay.ts";

const withSecret = (secret: string) =>
  make({
    RAZORPAY_ACCOUNT: Redacted.make("acc_1Walks"),
    RAZORPAY_KEY_ID: Redacted.make(keyId),
    RAZORPAY_KEY_SECRET: Redacted.make(secret),
    RAZORPAY_WEBHOOK_SECRET: Redacted.make(webhookSecret),
  });
const provider = withSecret(keySecret);

providerCases(
  () => ({ provider, withWrongKey: withSecret("wrong-secret"), company: new PretendRazorpay() }),
  {
    currency: "INR",
    // From https://razorpay.com/docs/payments/international-payments#supported-currencies
    amounts: [
      { currency: "INR", minorUnits: 210000, asked: "210000" },
      { currency: "JPY", minorUnits: 500, asked: "500" },
      { currency: "ISK", minorUnits: 500, asked: "500" },
      { currency: "MGA", minorUnits: 500, asked: "50000" },
      { currency: "KWD", minorUnits: 1230, asked: "1230" },
    ],
  },
);

const rupees = (amount: number) => ({ minorUnits: amount * 100, currency: "INR" });
const agreement = {
  every: "month",
  amount: rupees(499),
  most: rupees(600),
  description: "Choir membership: ₹499 a month",
} as const;
const chargeOf = (method: SavedMethod): Charge => ({
  id: crypto.randomUUID(),
  amount: agreement.amount,
  description: "Choir membership",
  method,
  buyer: { email: null, name: null },
});

/** A buyer who has paid once and allowed more. */
async function member(mandateMethod?: MandateMethod) {
  const razorpay = new PretendRazorpay();
  const { run, fail } = new Connection(razorpay);
  const checkout = checkoutOf("INR", {
    amount: agreement.amount,
    lines: [{ title: "Choir membership", amount: agreement.amount }],
    agreement,
    ...(mandateMethod && { mandateMethod }),
  });
  const { entrance } = await run(provider.open(checkout));
  razorpay.pay(checkout.id);
  const standing = await run(provider.look(checkout));
  if (standing?.state !== "paid" || !standing.method) throw new Error("There is no mandate.");
  const { method, reference: payment } = standing;
  return { razorpay, run, fail, checkout, entrance, method, payment };
}

it("registers an INR card by default and leaves one-off checkout unrestricted", async () => {
  const { razorpay, run, checkout, method } = await member();
  expect(razorpay.orderOf(checkout.id)?.body).toMatchObject({
    method: "card",
    customer_id: "cust_1",
  });
  expect(method.label).toBe("Visa 0153");
  const once = checkoutOf("INR");
  await run(provider.open(once));
  expect(razorpay.orderOf(once.id)?.body).not.toHaveProperty("method");
  expect(razorpay.orderOf(once.id)?.body).not.toHaveProperty("token");
});

it("registers UPI only when chosen by the buyer", async () => {
  const { razorpay, checkout, entrance, method } = await member("upi");
  expect(razorpay.orderOf(checkout.id)?.body).toMatchObject({
    method: "upi",
    customer_id: "cust_1",
    token: { max_amount: 600_00, frequency: "as_presented" },
    description: "Choir membership 499 a month",
  });
  expect(entrance).toMatchObject({
    kind: "script",
    options: {
      key: keyId,
      customer_id: "cust_1",
      recurring: "1",
      timeout: 35 * 60,
      prefill: { email: "asha@home.example" },
    },
  });
  expect(method.label).toBe("UPI");
  expect(method.reference).not.toContain("98765");
});

it("cannot reuse a card order or its mandate after a buyer switches to UPI", async () => {
  const razorpay = new PretendRazorpay();
  const { run, fail } = new Connection(razorpay);
  const card = checkoutOf("INR", { agreement });
  await run(provider.open(card));
  const upi = { ...card, mandateMethod: "upi" } as const;
  expect(await fail(provider.open(upi))).toMatchObject({ _tag: "ProviderUnclear" });
  razorpay.pay(card.id);
  expect(await run(provider.look(upi))).toMatchObject({ state: "paid", method: null });
});

it("recovers a refused duplicate receipt only at the original price", async () => {
  const razorpay = new PretendRazorpay();
  razorpay.refusesRepeatedReceipts = true;
  const { run, fail } = new Connection(razorpay);
  const checkout = checkoutOf("INR");
  const first = await run(provider.open(checkout));
  expect(await run(provider.open(checkout))).toEqual(first);
  expect(await fail(provider.open({ ...checkout, amount: rupees(19) }))).toMatchObject({
    _tag: "ProviderUnclear",
  });
});

it("recovers a single UPI debit when the reply is lost and payment details arrive late", async () => {
  const { razorpay, run, fail, method } = await member("upi");
  const charge = chargeOf(method);
  expect(await run(provider.lookCharge(charge))).toBeNull();
  razorpay.loseDebitReply = true;
  expect(await fail(provider.charge(charge))).toMatchObject({ _tag: "ProviderUnclear" });
  razorpay.loseDebitReply = false;
  razorpay.orderPayments = [];
  expect(await fail(provider.charge(charge))).toMatchObject({ _tag: "ProviderUnclear" });
  razorpay.orderPayments = null;
  expect(await run(provider.charge(charge))).toEqual({ state: "processing" });
  expect(razorpay.attempts).toHaveLength(2);
  const debit = razorpay.attempts[1]!;
  Object.assign(debit, { status: "captured", captured: true });
  razorpay.orderOf(charge.id)!.status = "paid";
  const notice = await signed({ payment: { entity: debit } });
  expect(await run(provider.readNotice(notice))).toEqual({ id: charge.id });
  expect(await run(provider.lookCharge(charge))).toEqual({
    state: "paid",
    amount: charge.amount,
    at: now,
    reference: debit.id,
    method,
  });
  expect(await run(provider.readNotice(notice))).toEqual({ id: charge.id });
  expect(await run(provider.charge(charge))).toMatchObject({ state: "paid", reference: debit.id });
  expect(razorpay.attempts).toHaveLength(2);
});

it.each([{ customer_id: "cust_other" }, { token_id: "token_other" }])(
  "blocks a debit if the original authorization changes to %j",
  async (change) => {
    const { razorpay, fail, method } = await member("upi");
    const charge = chargeOf(method);
    razorpay.attempts[0] = { ...razorpay.attempts[0]!, ...change };
    expect(await fail(provider.charge(charge))).toMatchObject({ _tag: "ProviderUnclear" });
    expect(razorpay.attempts).toHaveLength(1);
  },
);

it("requires the buyer before creating a debit above ₹15,000", async () => {
  const { razorpay, run, method } = await member();
  const charge = { ...chargeOf(method), amount: rupees(15_001) };
  expect(await run(provider.charge(charge))).toEqual({ state: "needs_buyer" });
  expect(razorpay.orders).toHaveLength(1);
});

it.each([
  ["insufficient_funds", "confirmed", "failed"],
  ["mandate_cancelled", "confirmed", "revoked"],
  ["payment_failed", "cancelled", "revoked"],
  ["mandate_paused", "paused", "needs_buyer"],
])("reports %s with a %s mandate as %s without a second debit", async (reason, status, state) => {
  const { razorpay, run, method } = await member();
  const charge = chargeOf(method);
  await run(provider.charge(charge));
  Object.assign(razorpay.attempts[1]!, { status: "failed", error_reason: reason });
  razorpay.mandate!.status = status;
  expect(await run(provider.lookCharge(charge))).toMatchObject({ state });
  expect(await run(provider.charge(charge))).toMatchObject({ state });
  expect(razorpay.attempts).toHaveLength(2);
});

it("requires buyer action while the mandate is paused", async () => {
  const { razorpay, run, method } = await member();
  razorpay.mandate!.status = "paused";
  expect(await run(provider.charge(chargeOf(method)))).toEqual({ state: "needs_buyer" });
});

it("waits for UPI cancellation confirmation and blocks new debits meanwhile", async () => {
  const { razorpay, run, fail, method } = await member("upi");
  expect(await fail(provider.forget(method))).toMatchObject({ _tag: "ProviderUnclear" });
  expect(razorpay.mandate?.status).toBe("cancellation_initiated");
  expect(await run(provider.charge(chargeOf(method)))).toMatchObject({ state: "revoked" });
  razorpay.mandate!.status = "cancelled";
  await run(provider.forget(method));
  expect(razorpay.mandate?.status).toBe("cancelled");
  expect(razorpay.attempts).toHaveLength(1);
});

it("distinguishes a refused token operation from a deleted card", async () => {
  const { razorpay, run, fail, method } = await member("card");
  razorpay.refusesTokenRead = true;
  expect(await fail(provider.forget(method))).toMatchObject({ _tag: "ProviderUnclear" });
  razorpay.refusesTokenRead = false;
  razorpay.refusesCancellation = true;
  expect(await fail(provider.forget(method))).toMatchObject({ _tag: "ProviderUnclear" });
  razorpay.refusesCancellation = false;
  await run(provider.forget(method));
  await run(provider.forget(method));
  expect(razorpay.mandate).toBeNull();
  expect(await run(provider.charge(chargeOf(method)))).toMatchObject({ state: "revoked" });
  expect(razorpay.attempts).toHaveLength(1);
});

it("reports a pending UPI debit as declined without collecting it again", async () => {
  const { razorpay, run, method } = await member("upi");
  const charge = chargeOf(method);
  expect(await run(provider.charge(charge))).toEqual({ state: "processing" });
  expect(await run(provider.lookCharge(charge))).toEqual({ state: "processing" });
  Object.assign(razorpay.attempts[1]!, { status: "failed", error_reason: "insufficient_funds" });
  expect(await run(provider.lookCharge(charge))).toMatchObject({
    state: "failed",
    reason: { because: "declined", said: "insufficient_funds" },
  });
  expect(await run(provider.charge(charge))).toMatchObject({ state: "failed" });
  expect(razorpay.attempts).toHaveLength(2);
});

it("reports a five-day late capture window and finds payment after checkout closes", async () => {
  const razorpay = new PretendRazorpay();
  const { run } = new Connection(razorpay);
  const checkout = checkoutOf("INR", { expiresAt: new Date("2026-12-25T10:35:00Z") });
  await run(provider.open(checkout));
  expect(razorpay.orderOf(checkout.id)?.body).toMatchObject({
    payment: { capture: "automatic", capture_options: { automatic_expiry_period: 7200 } },
  });
  expect(await run(provider.close(checkout))).toEqual({
    state: "abandoned",
    lateUntil: new Date("2026-12-30T10:35:00Z"),
  });
  razorpay.pay(checkout.id);
  expect(await run(provider.look(checkout))).toMatchObject({ state: "paid", method: null });
});

it("uses the captured payment amount and currency after a late authorization", async () => {
  const company = new PretendRazorpay();
  const { run } = new Connection(company);
  const checkout = checkoutOf("INR", { amount: rupees(2100) });
  await run(provider.open(checkout));
  company.decline(checkout.id);
  const attempt = company.attempts[0]!;
  Object.assign(attempt, { status: "authorized" });
  expect(await run(provider.look(checkout))).toEqual({ state: "processing" });
  Object.assign(attempt, { status: "captured", captured: true, amount: 209900, currency: "INR" });
  expect(await run(provider.look(checkout))).toMatchObject({
    state: "paid",
    amount: { currency: "INR", minorUnits: 209900 },
    reference: attempt.id,
  });
  Object.assign(attempt, { currency: "EUR" });
  expect(await run(provider.look(checkout))).toMatchObject({
    amount: { currency: "EUR", minorUnits: 209900 },
  });
  company.orders[0]!.status = "paid";
  if (!provider.history) throw new Error("Expected Razorpay history");
  expect((await run(provider.history(now))).paid).toMatchObject([
    {
      id: checkout.id,
      payment: attempt.id,
      amount: { currency: "EUR", minorUnits: 209900 },
    },
  ]);
});

it("leaves a paid order unresolved without one matching captured payment", async () => {
  const company = new PretendRazorpay();
  const { run, fail } = new Connection(company);
  const checkout = checkoutOf("INR");
  await run(provider.open(checkout));
  company.pay(checkout.id);
  const capture = company.attempts[0]!;
  for (const payments of [
    [],
    [{ ...capture, order_id: "order_elsewhere" }],
    [capture, { ...capture, id: "pay_other" }],
  ]) {
    company.orderPayments = payments;
    expect(await fail(provider.look(checkout))).toMatchObject({ _tag: "ProviderUnclear" });
  }
});

it("recovers a ₹100 refund after a conflict and refuses more than the remaining ₹399", async () => {
  const { razorpay, run, fail, payment } = await member();
  const refund = { id: crypto.randomUUID(), payment, amount: rupees(100) };
  razorpay.refundInFlight = true;
  expect(await fail(provider.refund(refund))).toMatchObject({ _tag: "ProviderUnclear" });
  razorpay.refundInFlight = false;
  expect(await run(provider.refund(refund))).toEqual({ state: "processing" });
  expect(await run(provider.refund(refund))).toEqual({
    state: "done",
    amount: refund.amount,
    at: now,
  });
  expect(razorpay.refunds).toHaveLength(1);
  const tooMuch = { ...refund, id: crypto.randomUUID(), amount: rupees(400) };
  expect(await fail(provider.refund(tooMuch))).toMatchObject({ _tag: "ProviderRefused" });
});

it("finds a partial refund behind 100 later refunds and reports its reversal", async () => {
  const { razorpay, run, payment } = await member();
  const refund = { id: crypto.randomUUID(), payment, amount: rupees(100) };
  await run(provider.refund(refund));
  const first = razorpay.refunds[0]!;
  for (let index = 0; index < 100; index += 1)
    razorpay.refunds.unshift({
      id: `rfnd_${index}-dashboard`,
      payment_id: payment,
      amount: 100,
      currency: "INR",
      status: "processed",
      notes: [],
      created_at: 1798192800,
    });
  expect(await run(provider.lookRefund(refund))).toMatchObject({
    state: "done",
    amount: { minorUnits: 10000, currency: "INR" },
  });
  first.status = "failed";
  expect(await run(provider.lookRefund(refund))).toMatchObject({ state: "failed" });
  if (!provider.history) throw new Error("Expected Razorpay history");
  expect((await run(provider.history(now))).takenBack).toEqual([payment]);
});

it("finds a dispute after a short page in both account and payment history", async () => {
  const { razorpay, run, payment } = await member();
  const dispute = {
    currency: "INR",
    created_at: now.getTime() / 1000,
    amount: 10000,
    status: "lost",
  };
  razorpay.disputePageSize = 1;
  razorpay.disputes.push(
    { ...dispute, id: "disp_other", payment_id: "pay_other" },
    { ...dispute, id: "disp_1", payment_id: payment },
  );
  if (!provider.history) throw new Error("Expected Razorpay history");
  expect((await run(provider.history(now))).takenBack).toContain(payment);
  expect(await run(provider.takenBack(payment))).toMatchObject([
    { id: "disp_1", why: "dispute", amount: rupees(100), decided: "lost" },
  ]);
});

it("keeps a dispute debit and an independent dashboard refund of equal value", async () => {
  const { razorpay, run, payment } = await member();
  const created_at = now.getTime() / 1000;
  const more = { currency: "INR", created_at };
  // Razorpay lists the disputes of everybody.
  for (let other = 0; other < 100; other += 1)
    razorpay.disputes.push({
      ...more,
      id: `disp_${other}`,
      payment_id: `pay_${other + 100}`,
      amount: 100,
      status: "lost",
    });
  razorpay.disputes.push(
    {
      ...more,
      id: "disp_lost",
      payment_id: payment,
      amount: 20_000,
      status: "lost",
      lifecycle: [
        {
          change: {
            new: { deduction_source_id: "jrn_1", deduction_source_type: "dispute_journal" },
          },
        },
      ],
    },
    { ...more, id: "disp_open", payment_id: payment, amount: 7000, status: "open" },
    { ...more, id: "disp_won", payment_id: payment, amount: 5000, status: "won" },
    {
      ...more,
      id: "disp_taken",
      payment_id: payment,
      amount: 5000,
      base_currency: "INR",
      amount_deducted: 3000,
      status: "open",
    },
  );
  const written = {
    ...more,
    id: "rfnd_dashboard",
    payment_id: payment,
    amount: 20_000,
    status: "processed",
    notes: [],
  };
  razorpay.refunds.push(written);
  const taken = await run(provider.takenBack(payment));
  expect(taken.toSorted((a, b) => a.id.localeCompare(b.id))).toMatchObject([
    { id: "disp_lost", why: "dispute", amount: rupees(200), decided: "lost" },
    { id: "disp_taken", why: "dispute", amount: rupees(30), decided: null },
    { id: "disp_won", why: "dispute", amount: rupees(50), decided: "won" },
    { id: "rfnd_dashboard", why: "refund", amount: rupees(200), decided: null },
  ]);
});

it("counts a sterling dispute once when Razorpay debits the merchant in rupees", async () => {
  const razorpay = new PretendRazorpay();
  const { run } = new Connection(razorpay);
  const checkout = checkoutOf("GBP");
  await run(provider.open(checkout));
  razorpay.pay(checkout.id);
  const paid = await run(provider.look(checkout));
  if (paid?.state !== "paid") throw new Error("Expected a paid order.");

  const claim = { amount: 300, currency: "GBP", created_at: now.getTime() / 1000 };
  const dispute = {
    ...claim,
    id: "disp_1",
    payment_id: paid.reference,
    status: "open",
    base_currency: "INR",
    amount_deducted: 33_000,
  };
  razorpay.disputes.push(dispute);
  const taken = () => run(provider.takenBack(paid.reference));
  const amount = { minorUnits: 300, currency: "GBP" };
  expect(await taken()).toMatchObject([{ why: "dispute", amount, decided: null }]);

  dispute.status = "lost";
  expect(await taken()).toMatchObject([{ why: "dispute", amount, decided: "lost" }]);
  const returned = { ...claim, payment_id: paid.reference, status: "processed", notes: [] };
  const debit = { ...returned, id: "rfnd_123" };
  razorpay.refunds.push(debit);
  razorpay.disputes[0] = {
    ...dispute,
    lifecycle: [
      { change: { new: { deduction_source_id: "123", deduction_source_type: "refund" } } },
    ],
  };
  expect(await taken()).toMatchObject([{ id: "disp_1", why: "dispute", amount, decided: "lost" }]);
  razorpay.refunds.unshift({ ...returned, id: "rfnd_shop", receipt: "return-234" });
  expect(await taken()).toMatchObject([
    { id: "rfnd_shop", why: "refund", amount },
    { id: "disp_1", why: "dispute", amount, decided: "lost" },
  ]);
});

it("keeps earlier and receipted refunds when a lost dispute has no deduction ID", async () => {
  const { razorpay, payment, run } = await member();
  const movement = {
    amount: 10000,
    currency: "INR",
    payment_id: payment,
    created_at: now.getTime() / 1000,
  };
  razorpay.disputes.push({ ...movement, id: "disp_1", status: "lost" });
  const returned = { ...movement, status: "processed", notes: [] };
  razorpay.refunds.push(
    { ...returned, id: "rfnd_earlier", created_at: movement.created_at - 60 },
    { ...returned, id: "rfnd_shop", receipt: "return-234" },
    { ...returned, id: "rfnd_unknown" },
  );
  expect(await run(provider.takenBack(payment))).toMatchObject([
    { id: "rfnd_earlier", why: "refund", amount: rupees(100) },
    { id: "rfnd_shop", why: "refund", amount: rupees(100) },
    { id: "disp_1", why: "dispute", amount: rupees(100), decided: "lost" },
  ]);
});

it("keeps an untagged dashboard refund alongside the refund of a lost dispute", async () => {
  const { razorpay, payment, run } = await member();
  const movement = {
    amount: 10000,
    currency: "INR",
    payment_id: payment,
    created_at: now.getTime() / 1000,
  };
  razorpay.disputes.push({
    ...movement,
    id: "disp_123",
    status: "lost",
    lifecycle: [
      {
        change: { new: { deduction_source_id: "123", deduction_source_type: "refund" } },
      },
    ],
  });
  const returned = { ...movement, status: "processed", notes: [] };
  razorpay.refunds.push({ ...returned, id: "rfnd_dashboard" }, { ...returned, id: "rfnd_123" });
  expect(await run(provider.takenBack(payment))).toMatchObject([
    { id: "rfnd_dashboard", why: "refund" },
    { id: "disp_123", why: "dispute", decided: "lost" },
  ]);
});

it("rejects a signed webhook sent for a different merchant account", async () => {
  const { fail } = new Connection(new PretendRazorpay());
  const notice = await signed(
    { refund: { entity: { payment_id: "pay_1", notes: [] } } },
    "acc_another",
  );
  expect(await fail(provider.readNotice(notice))).toMatchObject({ _tag: "NoticeForged" });
});

it("routes refund and dispute notices before the accompanying payment", async () => {
  const { run } = new Connection(new PretendRazorpay());
  const about = async (payload: Payload) => run(provider.readNotice(await signed(payload)));
  const payment = { entity: { id: "pay_1", notes: { pakshi_charge: "c1" } } };
  expect(await about({ payment })).toEqual({ id: "c1" });
  const refund = (notes: Record<string, string> | never[]) => ({
    entity: { id: "rfnd_1", payment_id: "pay_1", notes },
  });
  expect(await about({ payment, refund: refund({ pakshi_refund: "r1" }) })).toEqual({
    id: "r1",
  });
  expect(await about({ payment, refund: refund([]) })).toEqual({
    reference: "pay_1",
  });
  expect(await about({ payment, dispute: { entity: { payment_id: "pay_1" } } })).toEqual({
    reference: "pay_1",
  });
  expect(await about({ order: { entity: { id: "order_1", notes: [] } } })).toBeNull();
});

it("reconciles fees and debits by bank reference through the last complete Indian day", async () => {
  const company = new PretendRazorpay();
  const settled_at = Date.parse("2026-12-22T09:00:00Z") / 1000;
  // From the example of https://razorpay.com/docs/api/settlements/fetch-recon
  const line = {
    currency: "INR",
    description: null,
    payment_id: null,
    debit: 0,
    credit: 0,
    fee: 0,
    settlement_id: "setl_DGlQ1Rj8os78Ec",
    settlement_utr: "1568176960vxp0rj",
    settled_at,
  };
  company.settlements.set("2026-12-22", [
    { ...line, entity_id: "pay_wait", type: "payment", credit: 10000, settled_at: null },
    { ...line, entity_id: "pay_1", type: "payment", credit: 97_100, fee: 2900 },
    { ...line, entity_id: "rfnd_1", type: "refund", debit: 42_500, payment_id: "pay_1" },
    {
      ...line,
      entity_id: "adj_dispute",
      type: "adjustment",
      debit: 9000,
      payment_id: "pay_1",
      dispute_id: "disp_1",
    },
    { ...line, entity_id: "adj_1", type: "adjustment", credit: 1012, description: "test reason" },
  ]);
  const { payouts } = provider;
  if (!payouts) throw new Error("Expected Razorpay settlements");
  const since = new Date("2026-12-20T10:00:00Z");
  const { settled, until } = await new Connection(company).run(payouts({ since, beyond: since }));
  expect(until).toEqual(new Date("2026-12-24T18:30:00Z"));
  const payout = { id: "1568176960vxp0rj", at: new Date(settled_at * 1000) };
  expect(settled).toMatchObject([
    { kind: "payment", payment: "pay_1", amount: { minorUnits: 100_000 }, fee: 2900, payout },
    { kind: "back", payment: "pay_1", refund: "rfnd_1", amount: { minorUnits: -42_500 }, payout },
    { kind: "back", payment: "pay_1", refund: "disp_1", amount: { minorUnits: -9000 }, payout },
    { kind: "other", title: "test reason", amount: { minorUnits: 1012 }, payout },
  ]);
});

it("preserves the quoted time in Razorpay history even beside malformed metadata", async () => {
  const company = new PretendRazorpay();
  const { run } = new Connection(company);

  if (!provider.history) throw new Error("Expected Razorpay payment history");
  const quotedAt = Date.parse("2026-12-25T09:45:00.123Z");
  const valid = checkoutOf("INR", { quotedAt });
  const other = checkoutOf("INR");
  for (const checkout of [valid, other]) {
    await run(provider.open(checkout));
    company.pay(checkout.id);
  }
  const order = company.orders[1];
  if (!order) throw new Error("Missing second order");
  company.orders[1] = {
    ...order,
    notes: { pakshi_checkout: other.id, pakshi_quoted_at: "invalid" },
  };
  const { paid } = await run(provider.history(now));
  expect(paid.find(({ id }) => id === valid.id)?.quotedAt).toBe(quotedAt);
  expect(paid.find(({ id }) => id === other.id)).toMatchObject({ amount: other.amount });
  expect(paid.find(({ id }) => id === other.id)?.quotedAt).toBeUndefined();
});
