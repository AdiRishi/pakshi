import { Purchases } from "@pakshi/access-service";
import { Customers } from "@pakshi/customer-service";
import { Orders, type Order, type OrderTerms } from "@pakshi/order-service";
import type { Quote, QuoteSource } from "@pakshi/payment-service";
import { Site } from "@pakshi/runtime";
import { Passes } from "@pakshi/subscription-service";
import type { Terms } from "@repo/payments-contract";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";

import { isPaid, type Checkouts, type Paid } from "./checkouts.js";

/** The sale needs a module that is switched off, or goods that are gone. */
class NotYet extends Data.TaggedError("NotYet") {}

/** Everything the recipient can open once the buyer has paid. */
export function resourcesIn({ lines }: Quote) {
  const resources = lines.flatMap(({ fulfilment }) => {
    if (fulfilment.kind === "physical") return [];
    return fulfilment.kind === "access" ? [fulfilment.resource] : fulfilment.resources;
  });
  return [...new Set(resources)];
}

/** The modules that complete a sale. Each service that delivery uses belongs to one of them. */
export function modulesFor({ source, quote }: Terms) {
  const kinds = new Set(quote.lines.map(({ fulfilment }) => fulfilment.kind));
  return [
    ...(source === null ? [] : [source]),
    ...(kinds.has("access") ? ["access"] : []),
    ...(kinds.has("pass") ? ["subscriptions"] : []),
    ...(quote.delivery ? ["orders"] : []),
  ];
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

/** Hands over what a buyer paid for, and takes it back once they have all their money again. */
export const openDelivery = Effect.fnUntraced(function* (
  checkouts: Checkouts,
  source: (module: string) => QuoteSource | null,
) {
  const access = Option.getOrNull(yield* Effect.serviceOption(Purchases));
  const passes = Option.getOrNull(yield* Effect.serviceOption(Passes));
  const orders = Option.getOrNull(yield* Effect.serviceOption(Orders));
  const customers = Option.getOrNull(yield* Effect.serviceOption(Customers));
  const site = yield* Site;

  /** Turns the hold into a sale. Returns false if the goods are gone. */
  const settle = Effect.fnUntraced(function* (
    { checkoutId, buyer, terms }: Paid,
    options: { readonly reclaim: boolean },
  ) {
    if (terms.source === null) return true;
    const { id: quoteId, amount, currency } = terms.quote;
    const from = source(terms.source);
    if (!from) return yield* new NotYet();
    const payment = { buyer, checkoutId, amount, currency, quoteId };
    return (yield* from.settle(payment, options)) !== null;
  });

  const grant = Effect.fnUntraced(function* (row: Paid, direction: "fulfil" | "refund") {
    const { checkoutId, createdAt, terms } = row;
    const { lines, recipientId: customerId } = terms.quote;
    if (!customerId) return;
    const resources = lines.flatMap(({ fulfilment }) =>
      fulfilment.kind === "access" ? [fulfilment.resource] : [],
    );
    if (Array.isArrayNonEmpty(resources)) {
      if (!access) return yield* new NotYet();
      yield* access[direction]({ checkoutId, customerId, resources });
    }
    for (const { fulfilment } of lines) {
      if (fulfilment.kind !== "pass") continue;
      if (!passes) return yield* new NotYet();
      yield* passes[direction]({
        ...fulfilment,
        checkoutId,
        customerId,
        checkoutOpenedAt: createdAt,
      });
    }
  });

  const announcement = Effect.fnUntraced(function* (
    { checkoutId, terms }: Paid,
    order: Order | null,
  ) {
    const { recipientId: customerId, contact, lines } = terms.quote;
    const offered = terms.source === null;
    const [recipient] = customerId && customers ? yield* customers.find({ ids: [customerId] }) : [];
    const recipientId = recipient?.userId ?? null;
    return yield* site.event(
      "event:checkout.paid",
      {
        checkout: {
          id: checkoutId,
          items: lines.map(({ variantId, quantity }) =>
            offered ? { offer: variantId, quantity } : { variantId, quantity },
          ),
          recipientId,
          contact,
          order,
          resources: resourcesIn(terms.quote),
        },
      },
      checkoutId,
    );
  });

  const fulfil = Effect.fnUntraced(function* (row: Paid) {
    const { checkoutId, paymentId, buyer, terms } = row;
    const { amount, currency, contact, delivery } = terms.quote;
    const reversed = row.refunded === amount;
    let order: Order | null = null;
    if (yield* settle(row, { reclaim: !reversed })) {
      yield* grant(row, reversed ? "refund" : "fulfil");
      if (delivery) {
        if (!orders) return yield* new NotYet();
        const payment = { checkoutId, paymentId, buyer, amount, currency };
        order = yield* orders.fulfil({ ...payment, contact, terms: orderTerms(terms, delivery) });
        const { refunded, refundChange: change } = row;
        if (change > 0) yield* orders.refund({ ...payment, refunded: refunded ?? 0, change });
      }
    } else if (!reversed) return yield* new NotYet();
    yield* checkouts.recordDelivery(
      row,
      yield* Clock.currentTimeMillis,
      reversed ? [] : yield* announcement(row, order),
    );
  });

  /**
   * Passes on the refunded total. The sale goes back once the buyer has the whole amount. Until
   * then, an undelivered sale has nobody to tell, because its delivery reads the total itself.
   */
  const applyRefunds = Effect.fnUntraced(function* (row: Paid, delivered: boolean) {
    const { checkoutId, paymentId, buyer, terms, refundChange: change } = row;
    const { id: quoteId, amount, currency, delivery, giftCard } = terms.quote;
    const full = row.refunded === amount;
    if ((delivered || full) && (yield* settle(row, { reclaim: false }))) {
      if (full) {
        yield* grant(row, "refund");
        const from = terms.source === null ? null : source(terms.source);
        if (from && giftCard > 0)
          yield* from.refundGift({ quoteId, amount: giftCard, idempotencyKey: checkoutId });
      }
      if (delivery) {
        if (!orders || !delivered) return yield* new NotYet();
        const payment = { checkoutId, paymentId, buyer, amount, currency };
        yield* orders.refund({ ...payment, refunded: row.refunded ?? 0, change });
      }
    }
    yield* checkouts.applied(checkoutId, change, delivered ? "delivered" : "undelivered");
  });

  /** Returns whether the work is done. If not, the sale stays outstanding for the next pass. */
  const orLater = <A, R>(work: Effect.Effect<A, Error | NotYet, R>) =>
    work.pipe(
      Effect.as(true),
      Effect.catchTag("NotYet", () => Effect.succeed(false)),
    );

  /** Safe to repeat. It compares what the buyer paid and got back with what has been passed on. */
  return Effect.fnUntraced(function* (checkoutId: string) {
    const row = yield* checkouts.find(checkoutId);
    if (!isPaid(row)) return;
    const delivery = yield* Effect.exit(
      Effect.flatMap(checkouts.delivered(checkoutId), (done) =>
        done ? Effect.succeed(true) : orLater(fulfil(row)),
      ),
    );
    // Staff can refund the rest only once this refund is passed on, even if delivery fails.
    const current = yield* checkouts.find(checkoutId);
    if (isPaid(current) && current.refundChange !== current.appliedChange)
      yield* orLater(applyRefunds(current, Exit.isSuccess(delivery) && delivery.value));
    yield* delivery;
  });
});
