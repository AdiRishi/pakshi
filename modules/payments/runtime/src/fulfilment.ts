import type { PurchaseGrants } from "@pakshi/access-service";
import type { Terms } from "@repo/checkout";
import type { OrderRefund, OrderTerms, PaidOrder } from "@repo/orders-contract";
import type { Quote } from "@repo/quotes";
import { Array, Effect } from "effect";

import type { Database, Paid } from "./checkouts.js";
import type { PaidEvents } from "./paid-events.js";
import type { PaymentsOptions } from "./payments.js";
import { verifiedTotal, type VerifiedRefund } from "./refunds.js";
import type { QuoteSources } from "./sources.js";

export interface PassPeriod {
  readonly checkoutId: string;
  readonly checkoutOpenedAt: number;
  readonly customerId: string;
  readonly plan: string;
  readonly resources: readonly string[];
  readonly agreementId?: string;
  readonly startsAt: number;
  readonly endsAt: number;
}

export interface Passes {
  /** When the next period of this pass begins, or null if this customer cannot extend it. */
  renewalStart(pass: {
    readonly agreementId: string;
    readonly customerId: string;
    readonly plan: string;
  }): Effect.Effect<number | null>;
  fulfil(period: PassPeriod): Effect.Effect<void, string>;
  refund(period: PassPeriod): Effect.Effect<void, string>;
}

export interface Orders {
  fulfil(order: PaidOrder): Effect.Effect<string, string>;
  onRefund(refund: OrderRefund): Effect.Effect<void, string>;
  drain(orderId?: string): Effect.Effect<void>;
}

/** The enabled modules that hand over what a buyer paid for. A sale waits for one it needs. */
export interface FulfilmentModules {
  readonly access?: { readonly purchases: PurchaseGrants } | undefined;
  readonly subscriptions?: Passes | undefined;
  readonly orders?: Orders | undefined;
}

export interface FulfilmentOptions extends FulfilmentModules {
  readonly db: Database;
  readonly sources: QuoteSources;
  readonly events: PaidEvents;
}

/** Everything the recipient can open once the buyer has paid. */
export function resourcesIn({ lines }: Quote) {
  const resources = lines.flatMap(({ fulfilment }) => {
    if (fulfilment.kind === "physical") return [];
    return fulfilment.kind === "access" ? [fulfilment.resource] : fulfilment.resources;
  });
  return [...new Set(resources)];
}

function orderTerms(
  { source: stockedBy, quote }: Terms,
  delivery: NonNullable<Quote["delivery"]>,
): OrderTerms {
  const { id, lines, subtotal, discount, shipping, shippingTax, tax, taxMode, giftCard } = quote;
  return {
    reference: id,
    lines: lines.map(({ fulfilment, ...line }) => ({
      ...line,
      kind: fulfilment.kind === "physical" ? "physical" : "access",
    })),
    delivery,
    subtotal,
    discount,
    shipping,
    shippingTax,
    tax,
    taxMode,
    giftCard,
    stockedBy,
  };
}

const missing = (module: string) => Effect.fail(`Enable ${module} to complete this sale.`);

export function fulfilment(
  options: FulfilmentOptions,
): Pick<PaymentsOptions, "fulfil" | "onRefund"> {
  const { db, sources, events, access, subscriptions, orders } = options;

  /** Returns false when there is no sale to announce: the goods or the money went back. */
  const apply = Effect.fnUntraced(function* (
    { checkoutId, paymentId, buyer, createdAt, terms }: Paid,
    refund: VerifiedRefund | null,
  ): Effect.fn.Return<boolean, string> {
    const { quote } = terms;
    const { id: quoteId, amount, currency, recipientId: customerId, delivery, giftCard } = quote;
    const source = terms.source === null ? null : sources[terms.source];
    if (source === undefined) return yield* missing("the module that priced it");
    const full = refund?.refunded === amount;
    // A zero total is a reversal only when a verified refund actually exists.
    const reversed =
      full || (yield* Effect.promise(() => verifiedTotal(db, checkoutId)))?.refunded === amount;
    if (source) {
      const payment = { buyer, checkoutId, amount, currency, quoteId };
      if (!(yield* source.settle(payment, { reclaim: !reversed }))) {
        if (refund || reversed) return false;
        return yield* Effect.fail("The goods in this quote are no longer available.");
      }
    }
    if (customerId && (!refund || full)) {
      const direction = reversed ? "refund" : "fulfil";
      const resources = quote.lines.flatMap(({ fulfilment }) =>
        fulfilment.kind === "access" ? [fulfilment.resource] : [],
      );
      if (Array.isArrayNonEmpty(resources)) {
        if (!access) return yield* missing("Access");
        yield* access.purchases[direction]({ checkoutId, customerId, resources });
      }
      for (const { fulfilment } of quote.lines) {
        if (fulfilment.kind !== "pass") continue;
        if (!subscriptions) return yield* missing("Subscriptions");
        yield* subscriptions[direction]({
          ...fulfilment,
          checkoutId,
          customerId,
          checkoutOpenedAt: createdAt,
        });
      }
    }
    if (source && full && giftCard > 0) {
      const gift = { quoteId, amount: giftCard, idempotencyKey: checkoutId };
      const result = yield* source.refundGift(gift);
      if (result.status !== "saved") return yield* Effect.fail(result.status);
    }
    if (delivery) {
      if (!orders) return yield* missing("Orders");
      const payment = { checkoutId, paymentId, buyer, amount, currency };
      if (refund) yield* orders.onRefund({ ...payment, ...refund });
      else yield* orders.fulfil({ ...payment, terms: orderTerms(terms, delivery) });
    }
    return !reversed;
  });

  const fulfil = Effect.fnUntraced(function* (purchase: Paid) {
    if (!(yield* apply(purchase, null))) return;
    const { checkoutId, buyer, terms } = purchase;
    const { recipientId, amount, currency, lines } = terms.quote;
    const offered = terms.source === null;
    yield* events.save({
      checkoutId,
      buyer,
      recipientId,
      resources: resourcesIn(terms.quote),
      items: lines.map(({ variantId, quantity }) =>
        offered ? { offer: variantId, quantity } : { variantId, quantity },
      ),
      amount,
      currency,
    });
  });

  const onRefund = Effect.fnUntraced(function* (purchase: Paid, refund: VerifiedRefund) {
    if (!(yield* apply(purchase, refund))) yield* events.withdraw(purchase.checkoutId);
  });

  return { fulfil, onRefund };
}
