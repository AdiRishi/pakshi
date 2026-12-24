import type { D1Database } from "@cloudflare/workers-types";
import { makeAccess } from "@pakshi/access-runtime";
import { makeCommerce, type CommerceOptions, type Quote } from "@pakshi/commerce-runtime";
import { makeCustomers } from "@pakshi/customers-runtime";
import { makeOrders, type OrderTerms, type StockRestoration } from "@pakshi/orders-runtime";
import { makeSubscriptions } from "@pakshi/subscriptions-runtime";
import { Array, Effect } from "effect";

import { paidEvents, type CheckoutPaid, type EnqueuePaid } from "./paid-events.js";
import type { PaidCheckout, PaymentsOptions, RefundedCheckout } from "./payments.js";
import { verifiedTotal } from "./refunds.js";

export interface FulfilmentOptions extends Pick<CommerceOptions, "discounts"> {
  readonly db: D1Database;
  /** Accept the checkout.paid event once per checkoutId, including after a lost acknowledgement. */
  readonly enqueuePaid?: EnqueuePaid;
}

export interface CheckoutModules {
  readonly customers: ReturnType<typeof makeCustomers>;
  readonly access: ReturnType<typeof makeAccess>;
  readonly subscriptions: ReturnType<typeof makeSubscriptions>;
  readonly commerce: ReturnType<typeof makeCommerce>;
  readonly orders: ReturnType<typeof makeOrders>;
}

interface Fulfilment extends CheckoutModules, Pick<PaymentsOptions, "fulfil" | "onRefund"> {
  readonly events: ReturnType<typeof paidEvents>;
}

function orderTerms(quote: Quote, delivery: NonNullable<Quote["delivery"]>): OrderTerms {
  const { id, lines, subtotal, discount, shipping, shippingTax, tax, taxRule, giftCard } = quote;
  return {
    reference: id,
    lines: lines.map(({ fulfilment, ...line }) => ({ ...line, kind: fulfilment.kind })),
    delivery,
    subtotal,
    discount,
    shipping,
    shippingTax,
    tax,
    taxMode: taxRule.mode,
    giftCard,
  };
}

export function cartFulfilment(quote: Quote) {
  const resources = quote.lines.flatMap(({ fulfilment }) =>
    fulfilment.kind === "access" ? [fulfilment.resource] : [],
  );
  return {
    order: quote.delivery && orderTerms(quote, quote.delivery),
    grant:
      quote.recipientId && Array.isArrayNonEmpty(resources)
        ? { customerId: quote.recipientId, resources }
        : null,
  };
}

export function fulfilment({ db, enqueuePaid, discounts }: FulfilmentOptions): Fulfilment {
  const customers = makeCustomers(db);
  const access = makeAccess({ db, customers });
  const subscriptions = makeSubscriptions({ db, customers, access: access.memberships, plans: {} });
  const commerce = makeCommerce({ db, ...(discounts && { discounts }) });
  const events = paidEvents(db, enqueuePaid);
  const restoreStock = Effect.fnUntraced(function* ({
    reference,
    idempotencyKey,
    lines,
    reason,
  }: StockRestoration) {
    if (reference.startsWith("direct:")) return;
    const result = yield* commerce.restock({ quoteId: reference, lines, reason, idempotencyKey });
    if (result.status !== "saved") return yield* Effect.fail(result.status);
  });
  const orders = makeOrders({ db, restoreStock });

  const apply = Effect.fnUntraced(function* (
    purchase: PaidCheckout | RefundedCheckout,
  ): Effect.fn.Return<Pick<CheckoutPaid, "recipientId" | "resources">, string> {
    const { checkoutId, buyer, offer, amount, currency, fulfilment: item } = purchase;
    const refund = "refundId" in purchase ? purchase : null;
    const full = refund?.refunded === amount;

    if (item.kind === "access") {
      if (!refund || full)
        yield* access.purchases[full ? "refund" : "fulfil"]({ checkoutId, ...item });
      return { recipientId: item.customerId, resources: [item.resource] };
    }
    if (item.kind === "pass") {
      const period = { checkoutId, checkoutOpenedAt: purchase.createdAt, ...item };
      if (full) yield* subscriptions.refund(period);
      else if (!refund) yield* subscriptions.fulfil(period);
      return { recipientId: item.customerId, resources: item.resources ?? [] };
    }
    if (item.collection) {
      if (refund) yield* orders.onRefund(refund);
      else {
        const { title, label } = item.collection;
        yield* orders.fulfil({
          ...purchase,
          terms: {
            reference: item.reference,
            lines: [
              {
                kind: "physical",
                title,
                variantId: offer,
                quantity: 1,
                unitPrice: amount,
                discount: 0,
                discountLabel: null,
                promotion: 0,
                rateBps: 0,
                tax: 0,
                total: amount,
              },
            ],
            delivery: { kind: "collection", label },
            subtotal: amount,
            discount: 0,
            shipping: 0,
            shippingTax: 0,
            tax: 0,
            taxMode: "inclusive",
            giftCard: 0,
          },
        });
      }
      return { recipientId: null, resources: [] };
    }

    const quoteId = item.reference;
    // A zero total is a reversal only when a verified refund actually exists.
    const reversed =
      full || (yield* Effect.promise(() => verifiedTotal(db, checkoutId))) === amount;
    const payment = { buyer, checkoutId, amount, currency, quoteId };
    const quote = yield* commerce.settle(payment, { reclaim: !reversed });
    if (!quote) {
      // The holds went back before the payment arrived. A refund has nothing to reverse.
      if (refund || reversed) return { recipientId: null, resources: [] };
      return yield* Effect.fail("The goods in this quote are no longer available.");
    }
    const { order, grant } = cartFulfilment(quote);
    if (grant && (!refund || full)) {
      yield* access.purchases[reversed ? "refund" : "fulfil"]({ checkoutId, ...grant });
    }
    if (full && quote.giftCard > 0) {
      const result = yield* commerce.refundGift({
        quoteId,
        amount: quote.giftCard,
        idempotencyKey: checkoutId,
      });
      if (result.status !== "saved") return yield* Effect.fail(result.status);
    }
    if (order) {
      if (refund) yield* orders.onRefund(refund);
      else yield* orders.fulfil({ ...purchase, terms: order });
    }
    return { recipientId: quote.recipientId, resources: grant?.resources ?? [] };
  });

  const fulfil = Effect.fnUntraced(function* (purchase: PaidCheckout) {
    const granted = yield* apply(purchase);
    const { checkoutId, buyer, offer, amount, currency } = purchase;
    yield* events.save({ checkoutId, buyer, ...granted, offer, amount, currency });
  });

  return {
    customers,
    access,
    subscriptions,
    orders,
    commerce,
    events,
    fulfil,
    onRefund: (purchase: RefundedCheckout) => Effect.asVoid(apply(purchase)),
  };
}
