import { useQuery } from "@tanstack/react-query";
import { Infinity as Endless } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ask } from "../../api.ts";
import { Button } from "../../components/button.tsx";
import { Loading, LoadFailed } from "../../components/states.tsx";
import { Group } from "../../fields/group.tsx";
import type { Item } from "../../fields/values.ts";
import type { Stock } from "../data.ts";
import { CountRow } from "../stock/count-row.tsx";
import { SaveBar } from "../stock/save-bar.tsx";
import { useCounting } from "../stock/use-counting.ts";
import { nameOfVariant } from "./variants.ts";

/** How many there are of what a product comes in. It isn't part of the draft: buyers see it at once. */
export function ProductStock({
  product,
  variants,
}: {
  product: string;
  variants: readonly Item[];
}) {
  const { t } = useTranslation();
  const query = useQuery(ask("shop.stock", { products: [product] }));
  const counting = useCounting();
  const known = new Map(query.data?.map((stock) => [stock.variant, stock]));
  const rows = variants.map((variant) => ({
    name: nameOfVariant(variant) || t("stock.howMany"),
    stock: known.get(variant.id) ?? neverCounted(product, variant.id),
  }));
  const counted = rows.filter(({ stock }) => stock.stock !== null);
  return (
    <Group label={t("menu.stock")} help={t("stock.productHelp")}>
      {query.isPending && <Loading rows={2} />}
      {query.isLoadingError && <LoadFailed error={query.error} retry={() => query.refetch()} />}
      {query.data && (
        <>
          <ul className="divide-line border-line divide-y border-y">
            {rows.map(({ name, stock }) => (
              <CountRow key={stock.variant} name={name} stock={stock} counting={counting} />
            ))}
          </ul>
          {counted.length > 1 && (
            <div className="mt-2">
              <Button
                icon={<Endless aria-hidden />}
                onClick={() => {
                  for (const { stock } of counted) counting.type(stock, null);
                }}
              >
                {t("stock.allEndless")}
              </Button>
            </div>
          )}
          <SaveBar counting={counting} />
        </>
      )}
    </Group>
  );
}

const neverCounted = (product: string, variant: string): Stock => ({
  product,
  variant,
  title: "",
  options: {},
  isOnSale: false,
  isCounted: false,
  stock: 0,
  held: 0,
  toSend: 0,
});
