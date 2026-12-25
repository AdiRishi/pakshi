import { MILLION, mulDiv, partOf, shares, sum } from "./money.ts";

/** What a promotion takes off. Rates are in parts per million. */
export type Gives =
  | { readonly percent: number }
  | { readonly amount: number }
  /** Of every `buy + get` pieces, the cheapest `get` cost `percentOff` less. */
  | { readonly buy: number; readonly get: number; readonly percentOff: number }
  | { readonly freeDelivery: true };

export interface Promotion {
  readonly id: string;
  /** `null` for one that applies by itself. */
  readonly code: string | null;
  readonly gives: Gives;
  /** Only these things. `null` means everything except gift cards. */
  readonly on: {
    readonly tags?: readonly string[];
    readonly categories?: readonly string[];
  } | null;
  /** What the things have to cost before it, after the promotions that come first. */
  readonly fromSubtotal: number | null;
  /** `false`: it never adds to another one. The buyer gets whichever is better. */
  readonly withOthers: boolean;
  /** `false`: not on things whose price is a sale price already. */
  readonly withSale: boolean;
  readonly startsAt: number | null;
  readonly endsAt: number | null;
  readonly groups: readonly string[];
  /** How many orders can use it, and how many of one customer. */
  readonly uses: number | null;
  readonly usesEach: number | null;
}

export type NotNow = "not_yet" | "over" | "used_up" | "used_by_you" | "not_for_you";

/**
 * Why nobody in this position can use a promotion now, or `null` if they can. `used` counts the
 * orders that have it and the checkouts that hold it while somebody pays.
 */
export function whyNot(
  promotion: Promotion,
  at: {
    readonly now: number;
    readonly groups: readonly string[];
    readonly used: number;
    readonly usedByCustomer: number;
  },
): NotNow | null {
  if (promotion.startsAt !== null && at.now < promotion.startsAt) return "not_yet";
  if (promotion.endsAt !== null && at.now >= promotion.endsAt) return "over";
  if (promotion.groups.length && !promotion.groups.some((group) => at.groups.includes(group)))
    return "not_for_you";
  if (promotion.uses !== null && at.used >= promotion.uses) return "used_up";
  return promotion.usesEach !== null && at.usedByCustomer >= promotion.usesEach
    ? "used_by_you"
    : null;
}

/** What a promotion can look at. `value` is what all pieces cost before it. */
export interface Discountable {
  readonly quantity: number;
  readonly value: number;
  readonly tags: readonly string[];
  readonly categories: readonly string[];
  /** Its price is a sale price. */
  readonly onSale: boolean;
  readonly giftCard: boolean;
}

const isOn = (promotion: Promotion, thing: Discountable) => {
  if (thing.giftCard || (thing.onSale && !promotion.withSale)) return false;
  const { tags, categories } = promotion.on ?? {};
  return (
    (!tags || tags.some((tag) => thing.tags.includes(tag))) &&
    (!categories || categories.some((category) => thing.categories.includes(category)))
  );
};

/** For each thing: how many pieces are in a whole group of `size`, and how many of those are the cheap ones. */
function grouped(
  things: readonly Discountable[],
  targets: readonly number[],
  buy: number,
  get: number,
) {
  const pieces = targets.flatMap((index) => {
    const thing = things[index];
    return thing ? Array.from({ length: thing.quantity }, () => ({ index, thing })) : [];
  });
  // Dearest first, by the price of one piece, compared without a division.
  pieces.sort(
    (a, b) =>
      b.thing.value * a.thing.quantity - a.thing.value * b.thing.quantity || a.index - b.index,
  );
  const size = buy + get;
  const whole = pieces.length - (pieces.length % size);
  const count = (from: number) => {
    const found = new Map<number, number>();
    pieces.forEach(({ index }, position) => {
      if (position < whole && position % size >= from)
        found.set(index, (found.get(index) ?? 0) + 1);
    });
    return found;
  };
  return { inGroups: count(0), cheap: count(buy) };
}

/** What one promotion takes off each thing, given what the earlier ones left. */
function amountsOf(
  promotion: Promotion,
  things: readonly Discountable[],
  left: readonly number[],
): number[] {
  const { gives } = promotion;
  const nothing = things.map(() => 0);
  if ("freeDelivery" in gives) return nothing;
  const now = things.map((thing, index) => ({ ...thing, value: left[index] ?? 0 }));
  // A gift card is money, so it doesn't help a cart to reach an amount.
  if (
    promotion.fromSubtotal !== null &&
    sum(now.filter((thing) => !thing.giftCard).map((thing) => thing.value)) < promotion.fromSubtotal
  )
    return nothing;
  const targets = things.flatMap((thing, index) => (isOn(promotion, thing) ? [index] : []));
  const weights = now.map((thing, index) => (targets.includes(index) ? thing.value : 0));
  if ("percent" in gives) return shares(mulDiv(sum(weights), gives.percent, MILLION), weights);
  if ("amount" in gives) return shares(Math.min(sum(weights), gives.amount), weights);
  // What the groups save is shared between all their pieces, so a "free" piece isn't a line of zero
  // that stays with the buyer when the others come back.
  const { inGroups, cheap } = grouped(now, targets, gives.buy, gives.get);
  const saved = sum(
    now.map((thing, index) =>
      mulDiv(thing.value * (cheap.get(index) ?? 0), gives.percentOff, thing.quantity * MILLION),
    ),
  );
  return shares(
    saved,
    now.map((thing, index) => partOf(thing.value, inGroups.get(index) ?? 0, thing.quantity)),
  );
}

interface Taken {
  readonly promotionId: string;
  readonly amounts: readonly number[];
}

function together(things: readonly Discountable[], promotions: readonly Promotion[]): Taken[] {
  const left = things.map((thing) => thing.value);
  return promotions.flatMap((promotion) => {
    const amounts = amountsOf(promotion, things, left);
    if (sum(amounts) === 0) return [];
    amounts.forEach((amount, index) => (left[index] = (left[index] ?? 0) - amount));
    return [{ promotionId: promotion.id, amounts }];
  });
}

const worth = (taken: readonly Taken[]) => sum(taken.flatMap((one) => one.amounts));

/**
 * What each promotion takes off each thing, in the order of the promotions. A later one works on
 * what the earlier ones left, so they never take more than a thing costs. One that doesn't go with
 * others is tried alone, and the buyer gets whichever takes off more. "Free delivery" takes nothing
 * here: `price.ts` reads it.
 */
export function takenOff(
  things: readonly Discountable[],
  promotions: readonly Promotion[],
): Taken[] {
  const tries = [
    together(
      things,
      promotions.filter((promotion) => promotion.withOthers),
    ),
    ...promotions
      .filter((promotion) => !promotion.withOthers)
      .map((promotion) => together(things, [promotion])),
  ];
  return tries.reduce((best, one) => (worth(one) > worth(best) ? one : best));
}

/** `subtotal` is what the things that can be discounted cost after their discounts. */
export const givesFreeDelivery = (promotions: readonly Promotion[], subtotal: number) =>
  promotions.some(
    (promotion) =>
      "freeDelivery" in promotion.gives &&
      (promotion.fromSubtotal === null || subtotal >= promotion.fromSubtotal),
  );
