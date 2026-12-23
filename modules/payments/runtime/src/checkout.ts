import type { AcceptResult } from "@pakshi/commerce-runtime";
import type { PaymentPresentation } from "@pakshi/payment-service";
import {
  Offer,
  type CheckoutOffer,
  Terms,
  decodeInput,
  type CheckoutInput,
  type CheckoutResult,
  type CheckoutStatus,
  type PurchaseKey,
} from "@repo/checkout";
import { Clock, DateTime, Effect, Option, Schema } from "effect";

import { cartRecovery, type CartInspection } from "./carts.js";
import { fulfilment, type CheckoutModules, type FulfilmentOptions } from "./fulfilment.js";
import { paymentRuntime, type Payments, type PaymentsOptions } from "./payments.js";
import * as Recovery from "./recovery.js";

export type { CheckoutPaid } from "./paid-events.js";
export type { CartInspection } from "./carts.js";

const name = Schema.NonEmptyString.check(Schema.isTrimmed());
const label = name.check(Schema.isMaxLength(256));
export type { CheckoutOffer } from "@repo/checkout";
const validOffer = Schema.is(Offer);
const validName = Schema.is(name);
const validLabel = Schema.is(label);
const validPresentation = Schema.is(Terms.fields.presentation);

export interface CheckoutOptions
  extends Pick<PaymentsOptions, "attempts" | "provider" | "previousProviders">, FulfilmentOptions {
  readonly offers: Readonly<Record<string, CheckoutOffer>>;
  readonly returnOrigin: string;
  readonly presentation?: PaymentPresentation;
}

export interface StartCheckout extends PurchaseKey {
  readonly offer: string;
  readonly presentation?: PaymentPresentation;
  readonly recipientId?: string;
  readonly subscriberId?: string;
  /** The first checkout ID for a later paid period of the same membership. */
  readonly agreementId?: string;
}

export type ConfirmQuote = Parameters<CheckoutModules["commerce"]["accept"]>[0] & {
  readonly presentation?: PaymentPresentation;
};

export type Confirmation =
  | CheckoutResult
  | {
      readonly status: "blocked";
      readonly reason: Exclude<AcceptResult["status"], "accepted">;
    };

export interface Checkout
  extends
    CheckoutModules,
    Pick<Payments, "initialize" | "status" | "webhook" | "drain" | "refund" | "staff"> {
  start(input: StartCheckout): Effect.Effect<CheckoutResult>;
  confirm(input: ConfirmQuote): Effect.Effect<Confirmation>;
  recover(
    input: PurchaseKey | Pick<ConfirmQuote, "buyer" | "quoteId">,
  ): Effect.Effect<CheckoutStatus | null>;
  inspectCart(input: Pick<ConfirmQuote, "buyer" | "quoteId">): Effect.Effect<CartInspection | null>;
}

const directKey = ({ buyer, idempotencyKey }: PurchaseKey) => ({
  buyer,
  idempotencyKey: "direct:" + idempotencyKey,
});
const quoteKey = ({ buyer, quoteId }: ConfirmQuote) => ({
  buyer,
  idempotencyKey: "quote:" + quoteId,
});

function sameSelection(input: StartCheckout, terms: typeof Terms.Type) {
  const item = terms.fulfilment;
  return (
    input.offer === terms.offer &&
    (input.presentation === undefined || input.presentation === terms.presentation) &&
    input.recipientId === (item.kind === "access" ? item.customerId : undefined) &&
    input.subscriberId === (item.kind === "pass" ? item.customerId : undefined) &&
    input.agreementId === (item.kind === "pass" ? item.agreementId : undefined)
  );
}

export function makeCheckout(options: CheckoutOptions): Checkout {
  const { offers, returnOrigin, presentation = "hosted" } = options;
  const catalogue = new Map(Object.entries(offers));
  const returnUrl = new URL(returnOrigin).href;
  const { customers, access, subscriptions, commerce, orders, events, fulfil, onRefund } =
    fulfilment(options);
  const carts = cartRecovery({ commerce, customers, orders, access, attempts: options.attempts });
  const { payments, checkouts, attempt, resume } = paymentRuntime({
    ...options,
    carts,
    fulfil,
    onRefund,
    review: commerce.review,
  });

  const initialize = Effect.fnUntraced(function* () {
    yield* customers.initialize();
    yield* access.initialize();
    yield* subscriptions.initialize();
    yield* commerce.initialize();
    yield* orders.initialize();
    yield* payments.initialize();
    yield* events.initialize();
  });

  const direct = Effect.fnUntraced(function* (
    input: StartCheckout,
    item: CheckoutOffer,
    createdAt: number,
  ): Effect.fn.Return<CheckoutInput["fulfilment"] | null> {
    const rule = item.fulfilment;
    switch (rule.kind) {
      case "access":
        return input.recipientId ? { ...rule, customerId: input.recipientId } : null;
      case "order":
        return {
          kind: "order",
          reference: "direct:" + input.offer,
          collection: { title: item.title, label: rule.collection },
        };
      case "pass": {
        const { subscriberId: customerId, agreementId } = input;
        if (!customerId) return null;
        const { plan, resources, periodMonths } = rule;
        const startsAt =
          agreementId === undefined
            ? createdAt
            : yield* subscriptions.renewalStart({ agreementId, customerId, plan });
        if (startsAt === null) return null;
        const date = DateTime.make(startsAt);
        if (Option.isNone(date)) return null;
        const endsAt = DateTime.toEpochMillis(DateTime.add(date.value, { months: periodMonths }));
        return {
          kind: "pass",
          customerId,
          plan,
          resources,
          startsAt,
          endsAt,
          ...(agreementId !== undefined && { agreementId }),
        };
      }
    }
  });

  const start = Effect.fnUntraced(function* (
    input: StartCheckout,
  ): Effect.fn.Return<CheckoutResult> {
    if (!validName(input.buyer) || !validName(input.idempotencyKey) || !validLabel(input.offer))
      return { status: "invalid" };
    const key = directKey(input);
    let row = yield* Effect.promise(() => checkouts.byKey(key));
    if (!row) {
      const item = catalogue.get(input.offer);
      if (!validOffer(item)) return { status: "invalid" };
      const createdAt = yield* Clock.currentTimeMillis;
      const fulfilment = yield* direct(input, item, createdAt);
      if (!fulfilment) return { status: "invalid" };
      const terms = {
        ...item,
        offer: input.offer,
        presentation: input.presentation ?? presentation,
        fulfilment,
        returnUrl,
      };
      const decoded = decodeInput({ ...key, ...terms });
      if (Option.isNone(decoded) || !sameSelection(input, terms)) return { status: "invalid" };
      const fresh = yield* attempt(decoded.value, createdAt);
      if (!fresh) return { status: "unsupported" };
      row = yield* Effect.promise(() => checkouts.insert(fresh));
    }
    if (!row || !sameSelection(input, row.terms)) return { status: "conflict" };
    return yield* resume(row);
  });

  const confirm = Effect.fnUntraced(function* (
    input: ConfirmQuote,
  ): Effect.fn.Return<Confirmation> {
    const { presentation: requested, ...claim } = input;
    const choice = requested ?? presentation;
    if (!validPresentation(choice) || !validName(input.buyer) || !validLabel(input.quoteId))
      return { status: "invalid" };
    const key = quoteKey(input);
    let row = yield* Effect.promise(() => checkouts.byKey(key));
    if (!row) {
      const review = yield* commerce.review(claim);
      if (!review) return { status: "blocked", reason: "missing" };
      const { terms: quote, customerId, state } = review;
      if (state === "paid") return { status: "blocked", reason: "unavailable" };
      if (
        customerId !== (claim.customerId ?? null) ||
        quote.recipientId !== (claim.recipientId ?? null)
      )
        return { status: "blocked", reason: "changed" };
      const fresh = yield* attempt({
        ...key,
        offer: "cart",
        title: quote.lines[0].title,
        amount: quote.amount,
        currency: quote.currency,
        presentation: choice,
        returnUrl,
        fulfilment: {
          kind: "order",
          reference: quote.id,
          customerId,
          recipientId: quote.recipientId,
        },
      });
      if (!fresh) return { status: "unsupported" };
      const reserved = yield* Effect.promise(() =>
        Recovery.claimedCart(options.attempts, claim.buyer, quote),
      );
      if (!reserved) {
        const accepted = yield* commerce.accept(claim, checkouts.reservation(fresh, "hold"));
        if (accepted.status !== "accepted") return { status: "blocked", reason: accepted.status };
      }
      row = yield* Effect.promise(() => checkouts.byKey(key));
      if (!row && reserved) return { status: "blocked", reason: "conflict" };
      if (!row && state === "held") row = yield* Effect.promise(() => checkouts.insert(fresh));
    }
    const order = row?.terms.fulfilment;
    if (
      !row ||
      order?.kind !== "order" ||
      order.reference !== claim.quoteId ||
      (requested !== undefined && requested !== row.terms.presentation) ||
      (claim.customerId !== undefined && claim.customerId !== order.customerId) ||
      (claim.recipientId !== undefined && claim.recipientId !== order.recipientId)
    )
      return { status: "conflict" };
    return yield* resume(row);
  });

  const drain = Effect.fnUntraced(function* () {
    yield* payments.drain();
    yield* orders.drain();
    for (const hold of yield* commerce.dueHolds()) {
      const row = yield* Effect.promise(() => checkouts.byKey(quoteKey(hold)));
      if (row?.status === "expired") yield* carts.release(row);
    }
    yield* events.drain();
  });

  const inspectCart = Effect.fnUntraced(function* (input: Pick<ConfirmQuote, "buyer" | "quoteId">) {
    const key = quoteKey(input);
    const row = yield* Effect.promise(() => checkouts.lookup(key));
    if (row) return yield* carts.reconcile(row, "inspect");
    const saved = yield* Effect.option(
      Effect.tryPromise(() => Recovery.byKey(options.attempts, key)),
    );
    if (Option.isNone(saved)) return "evidence" as const;
    return saved.value ? yield* carts.reconcile(saved.value.attempt, "inspect") : null;
  });

  return {
    customers,
    access,
    subscriptions,
    commerce,
    orders,
    initialize,
    start,
    confirm,
    inspectCart,
    drain,
    status: payments.status,
    recover: (input) => payments.recover("quoteId" in input ? quoteKey(input) : directKey(input)),
    webhook: payments.webhook,
    refund: payments.refund,
    staff: payments.staff,
  };
}
