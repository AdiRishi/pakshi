import type { PaymentPresentation } from "@pakshi/payment-service";
import {
  Terms,
  type Attempt,
  type CheckoutResult,
  type CheckoutStatus,
  type Confirmation,
  type Offer,
  type OfferTax,
  type PurchaseKey,
} from "@repo/checkout";
import { Clock, Effect, Schema } from "effect";

import type { Database } from "./checkouts.js";
import { fulfilment, type FulfilmentModules } from "./fulfilment.js";
import { offerQuotes, sameSelection, type Selection } from "./offers.js";
import { paidEvents, type EnqueuePaid } from "./paid-events.js";
import { paymentRuntime, type PaymentsOptions } from "./payments.js";
import type { QuoteClaim, QuoteSources } from "./sources.js";
import { staffPayments } from "./staff.js";

const validPresentation = Schema.is(Terms.fields.presentation);
const validKey = Schema.is(Schema.NonEmptyString.check(Schema.isTrimmed()));

export interface CheckoutOptions
  extends Pick<PaymentsOptions, "provider" | "previousProviders">, FulfilmentModules {
  readonly db: Database;
  readonly returnOrigin: string;
  readonly presentation?: PaymentPresentation;
  readonly offers?: Readonly<Record<string, Offer>>;
  readonly tax?: OfferTax;
  /** The modules that price other sales, by the name each checkout saves. */
  readonly sources?: QuoteSources;
  /** Accept the checkout.paid event once per checkoutId, including after a lost acknowledgement. */
  readonly enqueuePaid?: EnqueuePaid;
}

export interface StartCheckout extends PurchaseKey, Selection {
  readonly customerId?: string;
  readonly presentation?: PaymentPresentation;
}
export interface ConfirmQuote extends QuoteClaim {
  readonly source: string;
  readonly presentation?: PaymentPresentation;
}
export type CheckoutKey = PurchaseKey | Pick<ConfirmQuote, "source" | "buyer" | "quoteId">;

type Payments = ReturnType<typeof paymentRuntime>;

export interface Checkout extends Pick<
  Payments,
  "initialize" | "status" | "webhook" | "deliver" | "reconcile" | "refund"
> {
  /** Sells an offer that the site defines in code. */
  start(input: StartCheckout): Effect.Effect<CheckoutResult>;
  /** Sells a quote that one of the sources priced. */
  confirm(input: ConfirmQuote): Effect.Effect<Confirmation>;
  recover(input: CheckoutKey): Effect.Effect<CheckoutStatus | null>;
  /** Stop an unpaid checkout and free its goods. A payment that got there first still completes. */
  cancel(input: CheckoutKey): Effect.Effect<CheckoutStatus | null>;
  /** Runs `deliver` after asking the merchants about open checkouts. Call it on a schedule. */
  readonly drain: Payments["poll"];
  readonly staff: ReturnType<typeof staffPayments>;
}

function storedKey(key: CheckoutKey): PurchaseKey {
  const { buyer } = key;
  const idempotencyKey =
    "quoteId" in key ? `quote:${key.source}:${key.quoteId}` : "offer:" + key.idempotencyKey;
  return { buyer, idempotencyKey };
}

export function makeCheckout({
  db,
  provider,
  previousProviders,
  returnOrigin,
  presentation = "hosted",
  offers = {},
  tax = { mode: "inclusive", rates: {} },
  sources = {},
  enqueuePaid,
  ...modules
}: CheckoutOptions): Checkout {
  const returnUrl = new URL(returnOrigin).href;
  const events = paidEvents(db, enqueuePaid);
  const quoteOffer = offerQuotes({ offers, tax, subscriptions: modules.subscriptions });
  const payments = paymentRuntime({
    db,
    provider,
    previousProviders,
    ...fulfilment({ db, sources, events, ...modules }),
    release: ({ buyer, terms: { source, quote } }, now) =>
      source === null ? [] : (sources[source]?.release({ buyer, quoteId: quote.id }, now) ?? null),
  });
  const { checkouts } = payments;
  const saved = (key: PurchaseKey) => Effect.promise(() => checkouts.byKey(key));

  const start = Effect.fnUntraced(function* (
    input: StartCheckout,
  ): Effect.fn.Return<CheckoutResult> {
    const { buyer, idempotencyKey, customerId = null, presentation: requested } = input;
    const choice = requested ?? presentation;
    if (!validKey(buyer) || !validKey(idempotencyKey) || !validPresentation(choice))
      return { status: "invalid" };
    const key = storedKey(input);
    let row = yield* saved(key);
    let fresh: Attempt | null = null;
    if (!row) {
      const now = yield* Clock.currentTimeMillis;
      const quote = yield* quoteOffer(input, now);
      if (!quote) return { status: "invalid" };
      const terms = { source: null, quote, customerId, presentation: choice, returnUrl };
      if (!sameSelection(input, terms)) return { status: "invalid" };
      const attempt = payments.attempt(key, terms, now);
      if (!attempt) return { status: "unsupported" };
      fresh = attempt;
      yield* Effect.promise(() => checkouts.reservation(attempt).run());
      row = yield* saved(key);
    }
    if (
      !row ||
      !sameSelection(input, row.terms) ||
      (requested !== undefined && requested !== row.terms.presentation)
    )
      return { status: "conflict" };
    return yield* payments.resume(row, fresh);
  });

  const confirm = Effect.fnUntraced(function* ({
    source: name,
    presentation: requested,
    ...claim
  }: ConfirmQuote): Effect.fn.Return<Confirmation> {
    const choice = requested ?? presentation;
    if (!validPresentation(choice)) return { status: "invalid" };
    const { buyer, quoteId, customerId, recipientId } = claim;
    const key = storedKey({ source: name, buyer, quoteId });
    let row = yield* saved(key);
    let fresh: Attempt | null = null;
    if (!row) {
      const source = sources[name];
      if (!source) return { status: "blocked", reason: "unavailable" };
      const review = yield* source.review(claim);
      if (!review) return { status: "blocked", reason: "missing" };
      const { terms: quote, customerId: owner } = review;
      if (owner !== (customerId ?? null) || quote.recipientId !== (recipientId ?? null))
        return { status: "blocked", reason: "changed" };
      const terms = { source: name, quote, customerId: owner, presentation: choice, returnUrl };
      fresh = payments.attempt(key, terms, yield* Clock.currentTimeMillis);
      if (!fresh) return { status: "unsupported" };
      const { status } = yield* source.accept(claim, checkouts.reservation(fresh));
      if (status !== "accepted") return { status: "blocked", reason: status };
      row = yield* saved(key);
    }
    if (
      !row ||
      (requested !== undefined && requested !== row.terms.presentation) ||
      (customerId !== undefined && customerId !== row.terms.customerId) ||
      (recipientId !== undefined && recipientId !== row.terms.quote.recipientId)
    )
      return { status: "conflict" };
    return yield* payments.resume(row, fresh);
  });

  const recover = Effect.fnUntraced(function* (key: CheckoutKey) {
    const row = yield* saved(storedKey(key));
    return row && (yield* payments.resume(row, null));
  });

  const cancel = Effect.fnUntraced(function* (key: CheckoutKey) {
    const row = yield* saved(storedKey(key));
    return row && (yield* payments.cancel(row));
  });

  const deliver = Effect.fnUntraced(function* () {
    yield* payments.deliver();
    if (modules.orders) yield* modules.orders.drain();
    yield* events.drain();
  });

  return {
    initialize: () => Effect.andThen(payments.initialize(), events.initialize()),
    start,
    confirm,
    recover,
    cancel,
    deliver,
    drain: () => Effect.andThen(payments.poll(), deliver()),
    status: payments.status,
    webhook: payments.webhook,
    reconcile: payments.reconcile,
    refund: payments.refund,
    staff: staffPayments(db, sources),
  };
}
