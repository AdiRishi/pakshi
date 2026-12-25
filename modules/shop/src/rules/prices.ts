/** One price of a variant in a market. `listId` is `null` for the usual price. */
export interface PriceRow {
  readonly listId: string | null;
  /** From this many on. */
  readonly minQuantity: number;
  readonly amount: number;
}

export interface PriceList {
  readonly id: string;
  /** A "sale" shows the usual price struck through. An "own" price is what a group pays. */
  readonly kind: "sale" | "own";
  readonly startsAt: number | null;
  readonly endsAt: number | null;
  /** Only for customers in one of these groups. Empty means everybody. */
  readonly groups: readonly string[];
}

export interface Buyer {
  readonly groups: readonly string[];
  readonly quantity: number;
  readonly now: number;
}

const isOpen = (list: PriceList, { groups, now }: Buyer) =>
  (list.startsAt === null || list.startsAt <= now) &&
  (list.endsAt === null || now < list.endsAt) &&
  (list.groups.length === 0 || list.groups.some((group) => groups.includes(group)));

/** The row for this quantity: the one with the highest `minQuantity` that it reaches. */
const tierOf = (rows: readonly PriceRow[], quantity: number) =>
  rows
    .filter((row) => row.minQuantity <= quantity)
    .sort((a, b) => b.minQuantity - a.minQuantity)[0];

/**
 * What one piece costs this buyer now, or `null` if the variant isn't sold in the market.
 *
 * 1. The usual price is the group's own price if they have one, and otherwise the price for everybody.
 * 2. A sale that is lower than that wins, and the usual price is shown as `was`.
 */
export function priceFor(
  rows: readonly PriceRow[],
  lists: readonly PriceList[],
  buyer: Buyer,
): { readonly amount: number; readonly was: number | null; readonly listId: string | null } | null {
  const open = lists.filter((list) => isOpen(list, buyer));
  const inLists = (kind: PriceList["kind"]) =>
    open
      .filter((list) => list.kind === kind)
      .flatMap((list) => {
        const row = tierOf(
          rows.filter((one) => one.listId === list.id),
          buyer.quantity,
        );
        return row ? [row] : [];
      });
  const own = inLists("own").sort((a, b) => a.amount - b.amount)[0];
  const usual =
    own ??
    tierOf(
      rows.filter((row) => row.listId === null),
      buyer.quantity,
    );
  const sale = inLists("sale").sort((a, b) => a.amount - b.amount)[0];
  if (sale && (!usual || sale.amount < usual.amount))
    return { amount: sale.amount, was: usual?.amount ?? null, listId: sale.listId };
  return usual ? { amount: usual.amount, was: null, listId: usual.listId } : null;
}
