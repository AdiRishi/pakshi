import type { Invocation } from "@pakshi/runtime";
import type {
  Cart,
  CartLine,
  Discount,
  DiscountInput,
  DiscountProposal,
  GiftCard,
  PrepareResult,
  Quote,
  Requirement,
} from "@repo/commerce-contract";
import { portion, price, type Contact } from "@repo/quotes";
import { Array, Clock, Effect, Option } from "effect";

import type { Offer, Terms } from "./catalogue.js";
import { delivery } from "./delivery.js";

/** Asks the site's own code what it takes off a line. Null if it has no say or gives nothing. */
export type DiscountFor = (
  input: DiscountInput,
) => Effect.Effect<DiscountProposal, Error, Invocation>;

export function distinct(lines: readonly CartLine[]) {
  return new Set(lines.map((item) => item.variantId)).size === lines.length;
}

interface Item {
  readonly offer: Offer;
  readonly quantity: number;
  readonly rateBps: number;
}

interface Calculation {
  readonly cart: Cart;
  readonly contact: Contact | null;
  readonly recipientId: string | null;
  readonly customerId: string | null;
  readonly catalogue: Terms;
  readonly gift: GiftCard | null;
  readonly discountFor: DiscountFor;
  readonly id: string;
}

function eligible(rule: Discount, now: number, net: number) {
  return (
    rule.minimumSubtotal <= net &&
    (rule.startsAt === undefined || rule.startsAt <= now) &&
    (rule.endsAt === undefined || rule.endsAt > now)
  );
}

export const calculate = Effect.fnUntraced(function* ({
  cart,
  contact,
  recipientId,
  customerId,
  catalogue,
  gift,
  discountFor,
  id,
}: Calculation): Effect.fn.Return<PrepareResult, never, Invocation> {
  const { offers, tax, method, discount } = catalogue;
  const { market, currency } = cart;
  const rates = new Map(Object.entries(tax?.rates ?? {}));
  let untaxed = false;
  let subtotal = 0;
  const items: Item[] = [];
  for (const { variantId, quantity } of cart.lines) {
    const offer = offers.get(variantId);
    if (!offer) return { status: "blocked", reason: "unavailable" };
    if (offer.available !== null && quantity > offer.available)
      return { status: "blocked", reason: "stock" };
    // One account can only use a recording once.
    if (offer.fulfilment.kind === "access" && quantity > 1)
      return { status: "blocked", reason: "quantity" };
    subtotal += offer.unitPrice * quantity;
    if (!Number.isSafeInteger(subtotal)) return { status: "blocked", reason: "amount" };
    const rateBps = rates.get(offer.taxClass);
    untaxed ||= rateBps === undefined;
    items.push({ offer, quantity, rateBps: rateBps ?? 0 });
  }

  if (!Array.isArrayNonEmpty(items)) return { status: "blocked", reason: "empty" };
  if (!tax || untaxed) return { status: "blocked", reason: "tax" };
  const requirements: Requirement[] = [];
  if (!recipientId && items.some(({ offer }) => offer.fulfilment.kind === "access"))
    requirements.push("recipient");
  let selected: Quote["delivery"] = null;
  if (items.some(({ offer }) => offer.fulfilment.kind === "physical")) {
    if (!contact?.name) requirements.push("contact");
    const result = delivery(cart, method, tax.country);
    if (result === "unavailable") return { status: "blocked", reason: "delivery" };
    if (result === "delivery" || result === "address") requirements.push(result);
    else selected = result;
  }
  if (Array.isArrayNonEmpty(requirements)) return { status: "incomplete", requirements };
  if (!contact) return { status: "incomplete", requirements: ["contact"] };

  const discounted = Effect.fnUntraced(function* ({ offer, quantity, rateBps }: Item) {
    const {
      productId,
      variantId,
      variantRevision,
      title,
      variantTitle,
      sku,
      fulfilment,
      taxClass,
      unitPrice,
      reduced,
    } = offer;
    const input = { market, currency, productId, variantId, unitPrice, quantity, customerId };
    const adjustment = yield* discountFor(input);
    return {
      productId,
      variantId,
      variantRevision,
      title,
      variantTitle,
      ...(sku !== null && { sku }),
      fulfilment,
      taxClass,
      rateBps,
      unitPrice,
      ...(reduced && { reduced: { from: reduced.from, label: reduced.label } }),
      quantity,
      discount: adjustment ? portion(unitPrice * quantity, adjustment.percentOff * 100) : 0,
      discountLabel: adjustment?.label ?? null,
    };
  });
  const priced = yield* Effect.option(Effect.forEach(items, discounted));
  if (Option.isNone(priced)) return { status: "blocked", reason: "hook" };
  const now = yield* Clock.currentTimeMillis;
  let savings = priced.value.reduce((sum, item) => sum + item.discount, 0);
  let promotion: Quote["promotion"] = null;
  if (cart.discountCode) {
    const net = subtotal - savings;
    if (!discount || !eligible(discount, now, net))
      return { status: "blocked", reason: "discount" };
    const { benefit, code, label } = discount;
    const amount =
      benefit.kind === "fixed" ? Math.min(net, benefit.amount) : portion(net, benefit.basisPoints);
    promotion = { code, label, amount };
    savings += amount;
  }

  const net = subtotal - savings;
  const free = method?.freeAbove !== undefined && net >= method.freeAbove;
  const charges = price(priced.value, {
    taxMode: tax.mode,
    taxShipping: tax.taxShipping,
    promotion: promotion?.amount ?? 0,
    shipping: selected && method && !free ? method.amount : 0,
  });
  if (!charges) return { status: "blocked", reason: "amount" };
  const { total, ...amounts } = charges;
  let expiresAt = now + 15 * 60_000;
  let giftCard = 0;
  if (cart.hasGiftCard) {
    if (
      !gift?.active ||
      gift.currency !== currency ||
      gift.available === 0 ||
      (gift.expiresAt !== null && gift.expiresAt <= now)
    )
      return { status: "blocked", reason: "giftCard" };
    giftCard = Math.min(total, gift.available);
    if (gift.expiresAt !== null) expiresAt = Math.min(expiresAt, gift.expiresAt);
  }
  return {
    status: "ready",
    quote: {
      id,
      cartId: cart.cartId,
      revision: cart.revision,
      market,
      currency,
      recipientId,
      contact,
      ...amounts,
      taxRevision: tax.revision,
      delivery: selected,
      promotion,
      giftCard,
      amount: total - giftCard,
      expiresAt,
    },
  };
});
