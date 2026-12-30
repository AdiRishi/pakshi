import {
  type Amount,
  type ProviderSchedules,
  ProviderRefused,
  ProviderUnclear,
  type RenewalMethod,
  type ScheduleQuery,
  type ScheduledPayment,
} from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { refused, type StripeApi, unanswered } from "./api.ts";
import { least, ours, theirs } from "./currencies.ts";
import { partsOf } from "./method.ts";
import { Names } from "./objects.ts";

const Subscription = Schema.Struct({
  id: Schema.String,
  customer: Schema.String,
  metadata: Names,
  status: Schema.String,
});

const Line = Schema.Struct({
  parent: Schema.NullOr(
    Schema.Struct({
      subscription_item_details: Schema.optionalKey(
        Schema.NullOr(
          Schema.Struct({
            subscription: Schema.NullOr(Schema.String),
            proration: Schema.Boolean,
          }),
        ),
      ),
    }),
  ),
  period: Schema.Struct({ start: Schema.Int, end: Schema.Int }),
});

const ListedLine = Schema.Struct({ id: Schema.String, ...Line.fields });

const Invoice = Schema.Struct({
  id: Schema.String,
  billing_reason: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  attempted: Schema.Boolean,
  amount_paid: Schema.Int,
  currency: Schema.String,
  lines: Schema.Struct({ data: Schema.Array(Line), has_more: Schema.Boolean }),
});

const InvoicePayment = Schema.Struct({
  id: Schema.String,
  invoice: Schema.String,
  status: Schema.String,
  amount_paid: Schema.NullOr(Schema.Int),
  currency: Schema.String,
  payment: Schema.Struct({ payment_intent: Schema.optionalKey(Schema.NullOr(Schema.String)) }),
  status_transitions: Schema.Struct({ paid_at: Schema.NullOr(Schema.Int) }),
});

const unclear = (message: string) => new ProviderUnclear({ message, keyRefused: false });
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);
const ended = ({ status }: typeof Subscription.Type) =>
  status === "canceled" || status === "incomplete_expired";

export const schedules = {
  allows: ({ minorUnits, currency }: Amount) => currency !== "INR" && minorUnits >= least(currency),
  timeZone: "UTC",
};

const supports = ({ amount, method }: RenewalMethod) =>
  schedules.allows(amount) && /^cus_\w+\/pm_\w+$/u.test(method.reference);

function isRenewalLine(line: typeof Line.Type, subscription: string) {
  const details = line.parent?.subscription_item_details;
  return details?.subscription === subscription && !details.proration;
}

function cycleLine(invoice: typeof Invoice.Type, subscription: string) {
  if (
    invoice.billing_reason !== "subscription_cycle" ||
    invoice.lines.has_more ||
    invoice.lines.data.length !== 1
  )
    return null;
  return invoice.lines.data.find((line) => isRenewalLine(line, subscription));
}

/** A trial invoice, a proration or the most recent invoice can all be for another period. */
const paymentFor = Effect.fnUntraced(function* (
  api: StripeApi,
  sub: typeof Subscription.Type,
  due: Date,
  dashboard: string,
): Effect.fn.Return<ScheduledPayment | null, ProviderUnclear> {
  const { id: subscription } = sub;
  const start = seconds(due);
  const matches = (line: typeof Line.Type) =>
    line.period.start === start && isRenewalLine(line, subscription);
  const found = yield* api.list("invoices", Invoice, { subscription }).pipe(
    Stream.filter((invoice) => invoice.billing_reason === "subscription_cycle"),
    Stream.mapEffect((invoice) => {
      const { lines } = invoice;
      if (!lines.has_more || lines.data.some(matches)) return Effect.succeed(invoice);
      return api.list(`invoices/${invoice.id}/lines`, ListedLine).pipe(
        Stream.runCollect,
        Effect.map((data) => ({ ...invoice, lines: { ...lines, data } })),
      );
    }),
    Stream.filter((invoice) => invoice.lines.data.some((line) => line.period.start === start)),
    Stream.runHead,
  );
  if (Option.isNone(found)) return null;
  const invoice = found.value;
  const stopped = ended(sub);
  const line =
    invoice.status === "paid" || (stopped && invoice.status === "void")
      ? invoice.lines.data.find(matches)
      : cycleLine(invoice, subscription);
  if (!line) return yield* unclear("Stripe returned an unexpected renewal invoice.");
  const payment = yield* collection(api, invoice, line, stopped);
  if (payment?.state !== "paid") return payment;
  return {
    ...payment,
    invoice: {
      reference: invoice.id,
      url: `${dashboard}/invoices/${encodeURIComponent(invoice.id)}`,
    },
  };
});

// Stripe still accepts manual payment on invoices written off as bad debt.
const payableStatuses = ["open", "uncollectible"];

const collection = Effect.fnUntraced(function* (
  api: StripeApi,
  invoice: typeof Invoice.Type,
  line: typeof Line.Type,
  stopped: boolean,
): Effect.fn.Return<ScheduledPayment | null, ProviderUnclear> {
  const payments = yield* api
    .list("invoice_payments", InvoicePayment, { invoice: invoice.id })
    .pipe(
      Stream.filter((payment) => payment.status !== "canceled"),
      Stream.runCollect,
    );
  if (invoice.status !== "paid") {
    if (invoice.amount_paid !== 0)
      return yield* unclear("Stripe received a partial renewal payment.");
    // Cancellation stops retries, but a debit already in flight can settle later.
    for (const payment of payments) {
      if (payment.status === "paid") return { state: "processing" };
      const intent = payment.payment.payment_intent;
      if (!intent) return yield* unclear("Stripe did not identify the pending debit.");
      const { status } = yield* api.get(
        `payment_intents/${intent}`,
        Schema.Struct({ status: Schema.String }),
      );
      if (status === "processing" || status === "succeeded" || status === "requires_capture")
        return { state: "processing" };
    }
    if (invoice.status === "void" || (stopped && invoice.status === "draft" && !invoice.attempted))
      return null;
    if (stopped && invoice.status && payableStatuses.includes(invoice.status))
      return { state: "retrying" };
    return { state: invoice.attempted ? "retrying" : "processing" };
  }
  const [paid] = payments;
  if (
    !paid ||
    payments.length !== 1 ||
    paid.status !== "paid" ||
    paid.invoice !== invoice.id ||
    !paid.payment.payment_intent ||
    paid.status_transitions.paid_at === null ||
    paid.amount_paid !== invoice.amount_paid ||
    paid.currency !== invoice.currency
  )
    return yield* unclear("Stripe did not identify one payment for this renewal.");
  return {
    state: "paid",
    starts: new Date(line.period.start * 1000),
    until: new Date(line.period.end * 1000),
    amount: ours(paid.amount_paid, paid.currency.toUpperCase()),
    reference: paid.payment.payment_intent,
    at: new Date(paid.status_transitions.paid_at * 1000),
  };
});

const closeInvoices = Effect.fnUntraced(function* (api: StripeApi, subscription: string) {
  for (const status of payableStatuses) {
    const invoices = yield* api
      .list("invoices", Invoice, { subscription, status })
      .pipe(Stream.runCollect);
    for (const invoice of invoices) {
      const line = cycleLine(invoice, subscription);
      if (!line || invoice.status !== status || invoice.amount_paid !== 0) continue;
      const payment = yield* collection(api, invoice, line, true);
      if (payment?.state !== "retrying") continue;
      const path = `invoices/${invoice.id}`;
      const result = yield* api
        .post(`${path}/void`, Invoice)
        .pipe(Effect.catchTag("StripeDeclined", () => api.get(path, Invoice)));
      if (result.id !== invoice.id || (result.status !== "void" && result.status !== "paid"))
        return yield* unclear("Stripe did not confirm closure of the renewal invoice.");
    }
  }
});

export function billing(api: StripeApi, isTest: boolean): ProviderSchedules {
  const dashboard = isTest ? "https://dashboard.stripe.com/test" : "https://dashboard.stripe.com";
  const get = (reference: string) => api.get(`subscriptions/${reference}`, Subscription);
  const find = Effect.fnUntraced(function* ({ id, reference, method }: Omit<ScheduleQuery, "due">) {
    const { customer } = partsOf(method);
    if (reference) {
      const sub = yield* get(reference);
      if (
        sub.id !== reference ||
        sub.customer !== customer ||
        sub.metadata?.["pakshi_subscription"] !== id
      )
        return yield* unclear("Stripe returned a different subscription.");
      return sub;
    }
    // Stripe omits cancelled subscriptions by default, even after a restore.
    const matches = yield* api
      .list("subscriptions", Subscription, { customer, status: "all" })
      .pipe(
        Stream.filter((sub) => sub.metadata?.["pakshi_subscription"] === id),
        Stream.runCollect,
      );
    if (matches.length > 1)
      return yield* unclear("Stripe has multiple subscriptions for this agreement.");
    const [match] = matches;
    if (match && match.customer !== customer)
      return yield* unclear("Stripe returned another customer's subscription.");
    return match ?? null;
  });

  return {
    supports,
    timeZone: schedules.timeZone,
    start: Effect.fn("Stripe.startSubscription")(
      function* (schedule) {
        if (!supports(schedule))
          return yield* new ProviderRefused({ message: "Stripe cannot schedule this renewal." });
        const existing = yield* find({ ...schedule, reference: null });
        if (existing) return existing.id;
        const { id, amount, every, description, firstDue } = schedule;
        const { customer, method } = partsOf(schedule.method);
        const metadata = { pakshi_subscription: id };
        const product = yield* api.post(
          "products",
          Schema.Struct({ id: Schema.String }),
          { name: description, metadata },
          `pakshi-product-${id}`,
        );
        const recurring =
          every === "quarter" ? { interval: "month", interval_count: 3 } : { interval: every };
        const sub = yield* api.post(
          "subscriptions",
          Subscription,
          {
            customer,
            metadata,
            default_payment_method: method,
            collection_method: "charge_automatically",
            "payment_settings[payment_method_types][]": "card",
            // Checkout already paid for the period before firstDue.
            trial_end: seconds(firstDue),
            items: {
              0: {
                price_data: {
                  product: product.id,
                  recurring,
                  currency: amount.currency.toLowerCase(),
                  unit_amount: theirs(amount),
                },
              },
            },
          },
          `pakshi-subscription-${id}`,
        );
        if (sub.customer !== customer || sub.metadata?.["pakshi_subscription"] !== id)
          return yield* unclear("Stripe did not confirm the requested subscription.");
        return sub.id;
      },
      Effect.catchTag("StripeDeclined", (error) => Effect.fail(refused(error))),
    ),
    read: Effect.fn("Stripe.readSubscription")(function* (query) {
      const sub = yield* find(query);
      if (!sub) return null;
      return {
        reference: sub.id,
        state: ended(sub) ? "stopped" : "active",
        payment: yield* paymentFor(api, sub, query.due, dashboard),
      } as const;
    }),
    stop: Effect.fn("Stripe.stopSubscription")(function* (reference) {
      const sub = yield* get(reference);
      if (sub.id !== reference || !sub.metadata?.["pakshi_subscription"])
        return yield* unclear("Stripe did not identify this Pakshi subscription.");
      if (!ended(sub)) {
        const stopped = yield* api
          .remove(`subscriptions/${reference}`, Subscription)
          .pipe(Effect.catchTag("StripeDeclined", (error) => Effect.fail(unanswered(error))));
        if (stopped.id !== reference || !ended(stopped))
          return yield* unclear("Stripe did not confirm cancellation.");
      }
      yield* closeInvoices(api, reference);
    }),
  };
}
