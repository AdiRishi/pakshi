import type { Column } from "@repo/ui";
import { useTranslation } from "react-i18next";

import { usePageNames } from "../../shell/menu.tsx";
import { useStock } from "../stock/use-stock.ts";

/** What is left of each product in a list of products. */
export function useStockColumn<Row extends { readonly id: string }>(
  rows: readonly Row[],
): Column<Row> {
  const { t } = useTranslation();
  const names = usePageNames();
  const { stocks } = useStock(rows.map(({ id }) => id));
  const byProduct = Map.groupBy(
    stocks.filter(({ isOnSale }) => isOnSale),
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
  return { name: "stock", label: names.stock, cell };
}
