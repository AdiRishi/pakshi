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
import { charges, delivery, portion } from "@repo/fulfilment";
import type { Offer, terms } from "@repo/product-catalogue";
import { Array, Effect, Option, Schema } from "effect";

export type DiscountHook = (input: DiscountInput) => DiscountProposal | Promise<DiscountProposal>;
const proposal = Schema.decodeUnknownSync(DiscountProposal, { onExcessProperty: "error" });

export function distinct(lines: readonly CartLine[]) {
  return new Set(lines.map((item) => item.variantId)).size === lines.length;
}

interface Calculation {
  readonly cart: Cart;
  readonly recipientId: string | null;
  readonly customerId: string | null;
  readonly catalogue: Awaited<ReturnType<typeof terms>>;
  readonly gift: GiftCard | null;
  readonly hooks: ReadonlyMap<string, DiscountHook>;
  readonly now: number;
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
  now,
  id,
}: Calculation): Effect.fn.Return<PrepareResult> {
  const { offers, tax, method, discount } = catalogue;
  const { market, currency } = cart;
  let subtotal = 0;
  const items: Array<{ offer: Offer; quantity: number }> = [];
  for (const { variantId, quantity } of cart.lines) {
    const offer = offers.get(variantId);
    if (!offer) return { status: "blocked", reason: "unavailable" };
    if (offer.available !== null && quantity > offer.available)
      return { status: "blocked", reason: "stock" };
    subtotal += offer.unitPrice * quantity;
    if (!Number.isSafeInteger(subtotal)) return { status: "blocked", reason: "amount" };
    items.push({ offer, quantity });
  }

  if (!Array.isArrayNonEmpty(items)) return { status: "blocked", reason: "empty" };
  if (!tax) return { status: "blocked", reason: "tax" };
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

  const priced = yield* Effect.option(
    Effect.forEach(items, ({ offer, quantity }) =>
      Effect.tryPromise(async (): Promise<QuoteLine> => {
        const {
          productId,
          variantId,
          variantRevision,
          title,
          variantTitle,
          fulfilment,
          unitPrice,
        } = offer;
        const hook = hooks.get(variantId);
        const adjustment = hook
          ? proposal(
              await hook({
                market,
                currency,
                productId,
                variantId,
                unitPrice,
                quantity,
                customerId,
              }),
            )
          : null;
        return {
          productId,
          variantId,
          variantRevision,
          title,
          variantTitle,
          fulfilment,
          unitPrice,
          quantity,
          discount: adjustment ? portion(unitPrice * quantity, adjustment.percentOff * 100) : 0,
          discountLabel: adjustment?.label ?? null,
        };
      }),
    ),
  );
  if (Option.isNone(priced)) return { status: "blocked", reason: "hook" };
  const lines = priced.value;
  let savings = lines.reduce((sum, item) => sum + item.discount, 0);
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

  const result = charges(subtotal - savings, tax, selected ? method : undefined);
  if (!result) return { status: "blocked", reason: "amount" };
  const { total, shipping, tax: taxAmount } = result;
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
      tax: taxAmount,
      giftCard,
      amount: total - giftCard,
      expiresAt,
    },
  };
});
