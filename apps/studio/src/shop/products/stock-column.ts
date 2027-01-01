import { variantLabel } from "@repo/definition/values";
import { useFormat, type Column } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { useStock } from "../stock/use-stock.ts";
import { words } from "./list-words.ts";

/** More names than that say less than their number. */
const mostNamed = 3;

/** How many buyers can still get of each product in a list, and which sizes are gone. */
export function useStockColumn<Row extends { readonly id: string }>(
  rows: readonly Row[],
): readonly Column<Row>[] {
  const text = useWords(words);
  const { number } = useFormat();
  const canCount = useCan()("stock.edit");
  const { stocks } = useStock(rows.map(({ id }) => id));
  const byProduct = Map.groupBy(
    stocks.filter(({ isOnSale }) => isOnSale),
    ({ product }) => product,
  );
  const cell = ({ id }: Row) => {
    const variants = byProduct.get(id);
    if (!variants) return "";
    if (variants.some(({ isCounted }) => !isCounted)) return text.uncounted;
    if (variants.some(({ free }) => free === null)) return text.endless;
    const gone = variants.filter(({ sellable }) => sellable === 0);
    // Why there are none stands in the column for buyers.
    if (gone.length === variants.length) return text.left(number(0));
    const items = variants.flatMap(({ components }) => components.map(({ item }) => item));
    if (new Set(items).size !== items.length)
      return text.sizesAvailable(number(variants.length - gone.length), number(variants.length));
    const left = number(variants.reduce((sum, { sellable }) => sum + (sellable ?? 0), 0));
    if (!gone.length) return text.left(left);
    return gone.length > mostNamed
      ? text.leftNotMany(left, number(gone.length))
      : text.leftNotAll(
          left,
          gone.map(({ options }) => variantLabel(options)),
        );
  };
  return canCount ? [{ name: "stock", label: text.stock, cell }] : [];
}
