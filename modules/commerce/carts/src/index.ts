import {
  DiscountProposal,
  type Cart,
  type CartLine,
  type Discount,
  type DiscountInput,
  type GiftCard,
  type PrepareResult,
  type Quote,
  type QuoteLine,
  type Requirement,
} from "@repo/commerce-contract";
import { allocate, delivery, portion, taxOn } from "@repo/fulfilment";
import type { Offer, terms } from "@repo/product-catalogue";
import { Array, Clock, Effect, Option, Schema } from "effect";

export type DiscountHook = (input: DiscountInput) => DiscountProposal | Promise<DiscountProposal>;
const proposal = Schema.decodeUnknownSync(DiscountProposal, { onExcessProperty: "error" });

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
  readonly recipientId: string | null;
  readonly customerId: string | null;
  readonly catalogue: Awaited<ReturnType<typeof terms>>;
  readonly gift: GiftCard | null;
  readonly hooks: ReadonlyMap<string, DiscountHook>;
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
  recipientId,
  customerId,
  catalogue,
  gift,
  hooks,
  id,
}: Calculation): Effect.fn.Return<PrepareResult> {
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
    const result = delivery(cart, method, tax.country);
    if (result === "unavailable") return { status: "blocked", reason: "delivery" };
    if (result === "delivery" || result === "address") requirements.push(result);
    else selected = result;
  }
  if (Array.isArrayNonEmpty(requirements)) return { status: "incomplete", requirements };

  const price = Effect.fnUntraced(function* ({ offer, quantity, rateBps }: Item) {
    const {
      productId,
      variantId,
      variantRevision,
      title,
      variantTitle,
      fulfilment,
      taxClass,
      unitPrice,
    } = offer;
    const hook = hooks.get(variantId);
    const input = { market, currency, productId, variantId, unitPrice, quantity, customerId };
    const adjustment = hook
      ? yield* Effect.tryPromise(async () => proposal(await hook(input)))
      : null;
    return {
      productId,
      variantId,
      variantRevision,
      title,
      variantTitle,
      fulfilment,
      taxClass,
      rateBps,
      unitPrice,
      quantity,
      discount: adjustment ? portion(unitPrice * quantity, adjustment.percentOff * 100) : 0,
      discountLabel: adjustment?.label ?? null,
    };
  });
  const priced = yield* Effect.option(Effect.forEach(items, price));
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

  const goods = priced.value.map((item) => item.unitPrice * item.quantity - item.discount);
  const shares = allocate(promotion?.amount ?? 0, goods);
  const lines = Array.map(priced.value, (item, index): QuoteLine => {
    const net = (goods[index] ?? 0) - (shares[index] ?? 0);
    const lineTax = taxOn(net, tax.mode, item.rateBps);
    return {
      ...item,
      promotion: shares[index] ?? 0,
      tax: lineTax,
      total: tax.mode === "inclusive" ? net : net + lineTax,
    };
  });
  const net = subtotal - savings;
  const free = method?.freeAbove !== undefined && net >= method.freeAbove;
  const shipping = selected && method && !free ? method.amount : 0;
  const delivered = lines.filter((line) => line.fulfilment.kind === "physical");
  const fees = allocate(
    tax.taxShipping ? shipping : 0,
    delivered.map((line) => line.total),
  );
  const shippingTax = delivered.reduce(
    (sum, line, index) => sum + taxOn(fees[index] ?? 0, tax.mode, line.rateBps),
    0,
  );
  const total =
    lines.reduce((sum, line) => sum + line.total, 0) +
    shipping +
    (tax.mode === "inclusive" ? 0 : shippingTax);
  if (!Number.isSafeInteger(total)) return { status: "blocked", reason: "amount" };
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
      lines,
      taxRule: tax,
      delivery: selected,
      promotion,
      subtotal,
      discount: savings,
      shipping,
      shippingTax,
      tax: lines.reduce((sum, line) => sum + line.tax, shippingTax),
      giftCard,
      amount: total - giftCard,
      expiresAt,
    },
  };
});
