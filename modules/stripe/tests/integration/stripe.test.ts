import type { Charge, SavedMethod, Webhook } from "@repo/payments/provider";
import { checkoutOf, Connection, now, providerCases } from "@repo/payments/provider-cases";
import * as Redacted from "effect/Redacted";
import { expect, it } from "vitest";

import { theirs } from "../../src/currencies.ts";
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

/**
 * From https://docs.stripe.com/currencies, for all countries together. An account can take most of
 * them, and Stripe refuses the others by itself.
 */
const currencies =
  `AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BWP BYN BZD CAD
  CDF CHF CLP CNY COP CRC CVE CZK DJF DKK DOP DZD EGP ETB EUR FJD FKP GBP GEL GIP GMD GNF GTQ GYD
  HKD HNL HTG HUF IDR ILS INR ISK JMD JOD JPY KES KGS KHR KMF KRW KWD KYD KZT LAK LBP LKR LRD LSL
  MAD MDL MGA MKD MMK MNT MOP MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP
  PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SEK SGD SHP SLE SOS SRD STD SZL THB TJS TND TOP TRY
  TTD TWD TZS UAH UGX USD UYU UZS VND VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW`.split(/\s+/u);

it("counts each currency as Pakshi does, or in smaller units", () => {
  const others = currencies
    .map((currency) => [currency, theirs({ minorUnits: 1, currency })] as const)
    .filter(([, units]) => units !== 1);
  expect(Object.fromEntries(others)).toEqual({ ISK: 100, UGX: 100 });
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
    taken.map(({ id, why, amount, decided }) => [id, why, amount.minorUnits, decided]).sort(),
  ).toEqual(
    [
      ["re_dashboard", "refund", 300, null],
      ["du_needs_response", "dispute", 300, null],
      ["du_won", "dispute", 300, "won"],
      ["du_lost", "dispute", 300, "lost"],
    ].sort(),
  );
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
    { payout: { ...paid, id: "po_failed", status: "failed" }, had: [{ id: "ignored" }] },
  );
  const { payouts } = withKey(key);
  expect(payouts).not.toBeNull();
  if (!payouts) return;
  const since = new Date("2026-12-20");
  const { settled } = await connection.run(payouts({ since, beyond: since }));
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
