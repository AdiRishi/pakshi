import type { Charge, SavedMethod, Webhook } from "@repo/payments/provider";
import { checkoutOf, Connection, now, providerCases } from "@repo/payments/provider-cases";
import * as Redacted from "effect/Redacted";
import { expect, it } from "vitest";

import { agreement, member, withKey } from "../membership.ts";
import { account, key, type Notified, PretendStripe, signed } from "../pretend-stripe.ts";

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

it("keeps test payments separate from the live account", () => {
  expect(withKey("rk_live_x").account).toBe(account);
  expect(withKey("rk_test_x").account).toBe(`test:${account}`);
});

const chargeOf = (method: SavedMethod): Charge => ({
  id: crypto.randomUUID(),
  amount: agreement.amount,
  description: agreement.description,
  method,
  buyer: { email: "asha@home.example", name: "Asha Rao" },
});

it("itemizes the map and postage at checkout", async () => {
  const stripe = new PretendStripe();
  await new Connection(stripe).run(withKey(key).open(checkoutOf("GBP")));
  const form = stripe.sessions[0]?.form;
  expect(form?.get("line_items[0][price_data][product_data][name]")).toBe("Printed map");
  expect(form?.get("line_items[0][price_data][unit_amount]")).toBe("1750");
  expect(form?.get("line_items[1][price_data][product_data][name]")).toBe("Postage");
  expect(form?.get("line_items[1][price_data][unit_amount]")).toBe("250");
});

it("charges £20 after a £5 voucher on a £25 map", async () => {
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
  if (!provider.history) throw new Error("Expected Stripe history");
  expect((await run(provider.history(now))).paid).toMatchObject([
    { id: checkout.id, reference, amount: { minorUnits: 1300, currency: "GBP" } },
  ]);
  expect(await fail(provider.look(checkoutOf("GBP", { reference })))).toMatchObject({
    _tag: "ProviderUnclear",
  });
});

it("removes a delayed debit from history if it fails after checkout completes", async () => {
  const company = new PretendStripe();
  const { run } = new Connection(company);
  const { open, history } = withKey(key);
  if (!history) throw new Error("Expected Stripe history");
  const checkout = checkoutOf("GBP");
  await run(open(checkout));
  company.payLater(checkout.id);
  Object.assign(company.intents[0]!, { created: now.getTime() / 1000 + 60 });
  expect((await run(history(now))).paid).toMatchObject([
    { id: checkout.id, pendingSince: now.getTime() },
  ]);

  company.intents[0]!.status = "requires_payment_method";
  expect((await run(history(now))).paid).toEqual([]);
});

it("recovers a lost card charge after key expiry without merging the next renewal", async () => {
  const { stripe, provider, connection, run, fail, method } = await member();
  expect(method.label).toBe("Visa 4242");
  const charge = { ...chargeOf(method), buyer: { email: null, name: null } };
  expect(await run(provider.lookCharge(charge))).toBeNull();
  connection.line = "lost";
  expect(await fail(provider.charge(charge))).toMatchObject({ _tag: "ProviderUnclear" });
  connection.line = "fine";
  const accepted = await run(provider.lookCharge(charge));
  expect(accepted).toMatchObject({
    state: "paid",
    amount: { minorUnits: 1200, currency: "GBP" },
    method,
  });

  stripe.answered.clear();
  const next = chargeOf(method);
  const second = await run(provider.charge(next));
  expect(second).toMatchObject({ state: "paid", amount: next.amount });
  stripe.pageSize = 1;
  expect(await run(provider.charge(charge))).toEqual(accepted);
  expect(await run(provider.lookCharge(charge))).toEqual(accepted);
  expect(stripe.intents.filter(({ amount }) => amount === 1200)).toHaveLength(2);
  if (!provider.history) throw new Error("Expected Stripe history");
  const { paid } = await run(provider.history(now));
  if (accepted?.state !== "paid" || second.state !== "paid")
    throw new Error("Expected both renewals.");
  expect(second.reference).not.toBe(accepted.reference);
  expect(paid.find(({ id }) => id === charge.id)?.payment).toBe(accepted.reference);
  expect(paid.find(({ id }) => id === next.id)?.payment).toBe(second.reference);
});

it("sends renewal receipts to the current email address", async () => {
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
])("reports the card decline %s as %s on charge and lookup", async (code, state) => {
  const { stripe, provider, run, method } = await member();
  stripe.declineCode = code;
  const charge = chargeOf(method);
  expect(await run(provider.charge(charge))).toMatchObject({ state });
  expect(await run(provider.lookCharge(charge))).toMatchObject({ state });
});

it("recovers one £5 refund after a lost reply and refuses more than the balance", async () => {
  const { stripe, provider, connection, run, fail, payment } = await member();
  const refund = { id: crypto.randomUUID(), payment, amount: { minorUnits: 500, currency: "GBP" } };
  connection.line = "lost";
  expect(await fail(provider.refund(refund))).toMatchObject({ _tag: "ProviderUnclear" });
  connection.line = "fine";
  const returned = { state: "done", amount: refund.amount, at: now };
  expect(await run(provider.lookRefund(refund))).toEqual(returned);
  stripe.answered.clear();
  expect(await run(provider.refund(refund))).toEqual(returned);
  expect(stripe.refunds).toHaveLength(1);
  expect(await run(provider.takenBack(payment))).toMatchObject([
    { id: refund.id, why: "refund", amount: { minorUnits: 500, currency: "GBP" } },
  ]);
  const tooMuch = { ...refund, id: "another", amount: { minorUnits: 1600, currency: "GBP" } };
  expect(await fail(provider.refund(tooMuch))).toMatchObject({ _tag: "ProviderRefused" });
});

it.each(["failed", "canceled"])(
  "releases the full balance when a pending refund is %s",
  async (status) => {
    const { stripe, provider, run, payment } = await member();
    const amount = { minorUnits: 2000, currency: "GBP" };
    const refund = { id: crypto.randomUUID(), payment, amount };
    stripe.refundStatus = "pending";
    expect(await run(provider.refund(refund))).toEqual({ state: "processing" });
    expect(await run(provider.lookRefund(refund))).toEqual({ state: "processing" });

    stripe.refunds[0]!.status = status;
    expect(await run(provider.lookRefund(refund))).toMatchObject({ state: "failed" });
    expect(await run(provider.takenBack(payment))).toEqual([]);

    stripe.refundStatus = "succeeded";
    const next = { id: crypto.randomUUID(), payment, amount };
    expect(await run(provider.refund(next))).toMatchObject({ state: "done", amount });
  },
);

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

it("routes charge and refund notices and rejects stale signatures", async () => {
  const provider = withKey(key);
  const { run, fail } = new Connection(new PretendStripe());
  const about = async (object: Notified) => run(provider.readNotice(await signed(object)));
  expect(await about({ metadata: { pakshi_charge: "c1" } })).toEqual({ id: "c1" });
  const refund = await signed({ metadata: { pakshi_refund: "r1" }, payment_intent: "pi_1" });
  expect(await run(provider.readNotice(refund))).toEqual({ id: "r1" });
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

it("moves and removes only the site webhook after a restore", async () => {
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

it("reconciles automatic payouts net of fees and refunds", async () => {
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
  if (!payouts) throw new Error("Expected Stripe payouts");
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

it("finds all 18 payout movements across overlapping date ranges", async () => {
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
  expect(movements).toEqual(new Set(company.payouts.flatMap(({ had }) => had.map(({ id }) => id))));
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
