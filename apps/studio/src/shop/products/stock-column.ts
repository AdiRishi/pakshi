import { productsCollection } from "@repo/definition";
import { useQueries } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ask } from "../../api.ts";
import type { Column } from "../../listing/table.tsx";
import { pageSize } from "../../listing/view.ts";

/** What is left of each product in a list of products. Another collection has no such column. */
export function useStockColumn<Row extends { readonly id: string }>(
  collection: string,
  rows: readonly Row[],
): readonly Column<Row>[] {
  const { t } = useTranslation();
  const isProducts = collection === productsCollection;
  const pages = isProducts
    ? [...Map.groupBy(rows, (_, index) => Math.floor(index / pageSize)).values()]
    : [];
  const answers = useQueries({
    queries: pages.map((page) => ask("shop.stock", { products: page.map(({ id }) => id) })),
  });
  if (!isProducts) return [];
  const byProduct = Map.groupBy(
    answers.flatMap(({ data }) => data?.filter(({ isOnSale }) => isOnSale) ?? []),
    ({ product }) => product,
  );
  const cell = ({ id }: Row) => {
    const variants = byProduct.get(id);
    if (!variants) return "";
    if (variants.some(({ isCounted }) => !isCounted)) return t("stock.uncountedShort");
    if (variants.some(({ stock }) => stock === null)) return t("stock.endless");
    const left = variants.reduce((sum, { stock }) => sum + (stock ?? 0), 0);
    return left ? t("stock.left", { count: left }) : t("stock.soldOut");
  };
  return [{ name: "stock", label: t("menu.stock"), isSortable: false, cell }];
}
