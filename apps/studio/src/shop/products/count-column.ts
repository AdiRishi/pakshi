import { useFormat, type Column } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { words } from "./list-words.ts";

/** How many products that are in the shop each category in a list has. */
export function useCountColumn<Row extends { readonly id: string }>(
  rows: readonly Row[],
): readonly Column<Row>[] {
  const text = useWords(words);
  const { number } = useFormat();
  const { data = [] } = useQuery({
    ...ask("shop.category_counts", { categories: rows.map(({ id }) => id) }),
    enabled: rows.length > 0,
  });
  const counts = new Map(data.map(({ category, products }) => [category, products]));
  const cell = ({ id }: Row) => {
    const count = counts.get(id);
    return count === undefined ? "" : text.inShop(count, number(count));
  };
  return [{ name: "products", label: text.products, isNumber: true, cell }];
}
