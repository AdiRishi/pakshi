import { checkoutOf, Connection, now } from "@repo/payments/provider-cases";
import { expect, it } from "vitest";

import { agreement, member, withKey } from "../membership.ts";
import { key, PretendStripe, signed } from "../pretend-stripe.ts";

async function membership() {
  const { stripe, provider, method, connection } = await member();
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

it("does not start a third schedule when two subscriptions claim the same agreement", async () => {
  const { stripe, connection, schedules, schedule, query } = await membership();
  await connection.run(schedules.start(schedule));
  stripe.pageSize = 1;
  stripe.subscriptions.push({ ...stripe.subscriptions[0]!, id: "sub_duplicate" });
  stripe.answered.clear();
  expect(await connection.fail(schedules.read(query))).toMatchObject({ _tag: "ProviderUnclear" });
  expect(await connection.fail(schedules.start(schedule))).toMatchObject({
    _tag: "ProviderUnclear",
  });
  expect(stripe.subscriptions).toHaveLength(2);
});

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

function pendingDebit(stripe: PretendStripe, invoice: string) {
  stripe.invoicePayments.push({
    id: "inpay_pending",
    invoice,
    status: "open",
    amount_paid: null,
    currency: "gbp",
    payment: { type: "payment_intent", payment_intent: "pi_renewal" },
    status_transitions: { paid_at: null },
  });
  const intent = {
    ...stripe.intents[0]!,
    id: "pi_renewal",
    status: "processing",
    amount_received: 0,
  };
  stripe.intents.push(intent);
  return intent;
}

it("keeps a void mixed invoice unresolved while a debit is in flight or partially paid", async () => {
  const { stripe, connection, schedules, reference, current, first } = await firstCycle();
  first.status = "void";
  first.lines.has_more = true;
  stripe.invoices.push(first);
  await connection.run(schedules.stop(reference));
  pendingDebit(stripe, first.id);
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
    const intent = pendingDebit(stripe, first.id);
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
  pendingDebit(stripe, first.id);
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
  stripe.invoicePayments.push(renewalPayment(first.id, starts + 600));
  expect(await connection.run(schedules.read(current))).toEqual({
    reference,
    state: "stopped",
    payment: {
      state: "paid",
      reference: "pi_renewal",
      invoice: {
        reference: "in_first",
        url: "https://dashboard.stripe.com/test/invoices/in_first",
      },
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

it("reports a paid renewal with prorations after the subscription stops", async () => {
  const { stripe, connection, schedules, reference, current, first, starts } = await firstCycle();
  const adjustment = (id: string) => ({
    id,
    parent: {
      type: "subscription_item_details",
      subscription_item_details: { subscription: reference, proration: true },
    },
    period: { start: starts - 86400, end: starts },
  });
  first.lines.data.unshift(adjustment("il_credit"), adjustment("il_debit"));
  stripe.invoices.push({ ...first, status: "paid", amount_paid: 2100 });
  stripe.invoicePayments.push({ ...renewalPayment(first.id, starts + 600), amount_paid: 2100 });
  await connection.run(schedules.stop(reference));
  expect(await connection.run(schedules.read(current))).toMatchObject({
    state: "stopped",
    payment: {
      state: "paid",
      reference: "pi_renewal",
      invoice: {
        reference: "in_first",
        url: "https://dashboard.stripe.com/test/invoices/in_first",
      },
      amount: { currency: "GBP", minorUnits: 2100 },
      starts: new Date("2027-01-25T10:00:00Z"),
      until: new Date("2027-02-25T10:00:00Z"),
    },
  });
});

function renewalPayment(invoice: string, paidAt: number) {
  return {
    id: "inpay_1",
    invoice,
    status: "paid",
    amount_paid: 1200,
    currency: "gbp",
    payment: { type: "payment_intent", payment_intent: "pi_renewal" },
    status_transitions: { paid_at: paidAt },
  };
}

it.each([
  { evidence: "a partial payment", change: { amount_paid: 500 } },
  { evidence: "a different currency", change: { currency: "usd" } },
  {
    evidence: "a payment without a PaymentIntent",
    change: { payment: { type: "charge", charge: "ch_1" } },
  },
  { evidence: "a missing payment time", change: { status_transitions: { paid_at: null } } },
] as const)("leaves a paid renewal unresolved with $evidence", async ({ change }) => {
  const { stripe, connection, schedules, current, first, starts } = await firstCycle();
  stripe.invoices.push({ ...first, status: "paid", amount_paid: 1200 });
  stripe.invoicePayments.push({ ...renewalPayment(first.id, starts + 600), ...change });
  expect(await connection.fail(schedules.read(current))).toMatchObject({ _tag: "ProviderUnclear" });
});

it("keeps a second payment on the next page from passing as a single renewal", async () => {
  const { stripe, connection, schedules, current, first, starts } = await firstCycle();
  stripe.invoices.push({ ...first, status: "paid", amount_paid: 1200 });
  stripe.pageSize = 1;
  const payment = renewalPayment(first.id, starts + 600);
  stripe.invoicePayments.push(payment, {
    ...payment,
    id: "inpay_2",
    payment: { type: "payment_intent", payment_intent: "pi_other" },
  });
  expect(await connection.fail(schedules.read(current))).toMatchObject({ _tag: "ProviderUnclear" });
});

it("routes both Stripe subscription and invoice notices to the agreement", async () => {
  const { run } = new Connection(new PretendStripe());
  const metadata = { pakshi_subscription: "choir-1" };
  const provider = withKey(key);
  const invoice = await signed({ parent: { subscription_details: { metadata } } });
  const subscription = await signed({ metadata });
  for (const notice of [invoice, subscription, invoice])
    expect(await run(provider.readNotice(notice))).toEqual({ id: "choir-1" });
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
  if (!provider.history) throw new Error("Expected Stripe history");
  expect((await run(provider.history(now))).paid).toMatchObject([
    { id: checkout.id, amount: { minorUnits: 0, currency: "GBP" }, payment: null },
  ]);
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
