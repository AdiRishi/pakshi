import type { CommerceOverview as Overview, Variant } from "@pakshi/staff";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { SearchInput } from "../components/search-box.tsx";
import { Empty } from "../components/states.tsx";
import { useLocale } from "../i18n/index.ts";
import { stockOf } from "./catalogue.ts";
import { StockDialog } from "./stock-dialog.tsx";
import { StorePage } from "./store-page.tsx";

export function StockPage() {
  return (
    <StorePage section="stock" download="products" action={() => null}>
      {(overview) => <StockTable overview={overview} />}
    </StorePage>
  );
}

function StockTable({ overview }: { overview: Overview }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Variant["id"]>();
  const words = q.trim().toLowerCase();
  const titles = new Map(overview.products.map(({ id, title }) => [id, title]));
  const goods = overview.variants
    .filter(({ fulfilment }) => fulfilment.kind === "physical")
    .map((variant) => ({
      variant,
      product: titles.get(variant.productId) ?? variant.productId,
      stock: stockOf(overview, variant.id),
    }))
    .sort((left, right) => left.product.localeCompare(right.product, locale));
  const found = goods.filter(({ variant, product }) =>
    `${product} ${variant.title} ${variant.sku ?? ""}`.toLowerCase().includes(words),
  );
  const edited = goods.find(({ variant }) => variant.id === editing);
  const count = (units: number) => units.toLocaleString(locale);

  if (!goods.length) {
    return <Empty title={t("store.stock.none")} help={t("store.stock.noneHelp")} />;
  }
  return (
    <>
      <div className="mt-4 px-5 lg:px-8">
        <SearchInput label={t("store.product.search")} value={q} onChange={setQ} />
      </div>
      {found.length === 0 ? (
        <Empty title={t("store.emptySearch")} help={t("store.emptySearchHelp")} />
      ) : (
        <div className="mt-3 px-5 lg:px-8">
          <table className="w-full table-fixed">
            <thead className="text-muted border-line border-b text-right">
              <tr>
                <th scope="col" className="py-2 text-left font-normal">
                  {t("store.stock.item")}
                </th>
                <th scope="col" className="w-24 py-2 font-normal max-sm:hidden">
                  {t("store.stock.onHand")}
                </th>
                <th scope="col" className="w-28 py-2 font-normal max-sm:hidden">
                  {t("store.stock.heldLabel")}
                </th>
                <th scope="col" className="w-24 py-2 font-normal">
                  {t("store.stock.availableLabel")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-line divide-y text-right tabular-nums">
              {found.map(({ variant, product, stock }) => {
                const { onHand = 0, held = 0, available = 0 } = stock ?? {};
                return (
                  <tr key={variant.id} className="hover:bg-mist relative transition-colors">
                    <th scope="row" className="py-3 pr-3 text-left font-normal">
                      <button
                        type="button"
                        onClick={() => setEditing(variant.id)}
                        className="block w-full text-left after:absolute after:inset-0"
                      >
                        <span className="block truncate text-base font-medium">{product}</span>
                        <span className="text-muted block truncate">
                          {[variant.title, variant.sku].filter(Boolean).join(", ")}
                        </span>
                      </button>
                      {held > 0 && (
                        <span className="text-muted sm:hidden">
                          {t("store.stock.heldOf", { count: held, onHand: count(onHand) })}
                        </span>
                      )}
                    </th>
                    <td className="max-sm:hidden">{count(onHand)}</td>
                    <td className="text-muted max-sm:hidden">{count(held)}</td>
                    <td className="text-base font-medium">
                      {available ? (
                        count(available)
                      ) : (
                        <span className="bg-beak-wash text-beak-ink rounded-md px-2 py-1">0</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {edited && (
        <StockDialog
          overview={overview}
          variant={edited.variant}
          onClose={() => setEditing(undefined)}
        />
      )}
    </>
  );
}
