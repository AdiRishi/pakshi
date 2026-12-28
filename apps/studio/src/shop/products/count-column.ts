import { useFormat, type Column } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { words } from "./list-words.ts";

/** How many published products each category in a list has, and how many of them buyers can get. */
export function useCountColumn<Row extends { readonly id: string }>(
  rows: readonly Row[],
): readonly Column<Row>[] {
  const text = useWords(words);
  const { number } = useFormat();
  const { data = [] } = useQuery({
    ...ask("shop.category_counts", { categories: rows.map(({ id }) => id) }),
    enabled: rows.length > 0,
  });
  const counts = new Map(data.map((one) => [one.category, one]));
  const cell = ({ id }: Row) => {
    const count = counts.get(id);
    if (!count) return "";
    const { products, buyable } = count;
    const all = text.inShop(products, number(products));
    if (buyable === products) return all;
    return `${all}, ${buyable ? text.someBuyable(number(buyable)) : text.noneBuyable}`;
  };
  return [{ name: "products", label: text.products, isNumber: true, cell }];
}
