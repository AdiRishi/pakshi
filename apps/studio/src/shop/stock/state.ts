import type { Item } from "./items.ts";

type Counted = Pick<
  Item,
  "free" | "held" | "isCounted" | "isLow" | "advance" | "sells" | "variants"
>;

/** Pieces that buyers have paid for and that no delivery on its way covers. */
export const missingOf = ({ free, sells }: Pick<Item, "free" | "sells">) =>
  Math.max(0, -(free ?? 0) - sells);

/** What staff should know first about an item, or nothing if it simply sells. */
export function stateOf(item: Counted) {
  const { free, held, isCounted, isLow, advance, variants } = item;
  if (free === null) return null;
  if (!isCounted) return "uncounted";
  if (missingOf(item) > 0) return "short";
  if (!variants.some(({ isOnSale }) => isOnSale)) return "offSale";
  if (free + advance <= 0) return "soldOut";
  if (free + advance - held <= 0) return "allHeld";
  if (free - held <= 0) return "advance";
  return isLow ? "low" : null;
}
