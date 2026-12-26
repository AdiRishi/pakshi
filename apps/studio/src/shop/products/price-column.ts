import type { Column } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { useCan } from "../../shell/me.ts";
import { words } from "./list-words.ts";

/** What each product in a list costs in the shop, for whoever may see amounts. */
export function usePriceColumn<Row extends { readonly id: string }>(
  rows: readonly Row[],
): readonly Column<Row>[] {
  const text = useWords(words);
  const money = useMoney();
  const seesMoney = useCan()("payments.read");
  const { data = [] } = useQuery({
    ...ask("shop.price_list", { products: rows.map(({ id }) => id) }),
    enabled: seesMoney && rows.length > 0,
  });
  const prices = new Map(data.map((price) => [price.product, price]));
  const cell = ({ id }: Row) => {
    const price = prices.get(id);
    if (!price) return "";
    const [from, to] = [money(price.from), money(price.to)];
    return from === to ? from : text.fromTo(from, to);
  };
  return seesMoney ? [{ name: "price", label: text.price, isNumber: true, cell }] : [];
}
