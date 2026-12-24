import type { CommerceOverview as Overview, Product } from "@pakshi/staff";
import { Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { SearchInput } from "../components/search-box.tsx";
import { Empty } from "../components/states.tsx";
import { useLocale } from "../i18n/index.ts";
import { Thumbnail } from "../images/photo.tsx";
import { formatMoney } from "../money.ts";
import { ArrangeButton } from "./arrange.tsx";
import { mainRegion, priceOf, productState, regionsOf, stockOf, type Region } from "./catalogue.ts";
import { ProductDialog } from "./product-dialog.tsx";
import { RegionSelect } from "./region-select.tsx";
import { SaleMark } from "./sale-mark.tsx";
import { StorePage } from "./store-page.tsx";

export function ProductsPage() {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  return (
    <StorePage
      section="products"
      download="products"
      action={(overview) => (
        <div className="flex flex-wrap gap-2">
          <ArrangeButton kind="products" items={overview.products} />
          <Button variant="primary" icon={<Plus aria-hidden />} onClick={() => setAdding(true)}>
            {t("store.product.add")}
          </Button>
          {adding && (
            <ProductDialog
              overview={overview}
              product={undefined}
              onClose={() => setAdding(false)}
              onSaved={(product) => {
                navigate({ to: "/store/products/$product", params: { product } }).catch(
                  reportError,
                );
              }}
            />
          )}
        </div>
      )}
    >
      {(overview) => <Products overview={overview} />}
    </StorePage>
  );
}

function Products({ overview }: { overview: Overview }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const regions = regionsOf(overview);
  const [chosen, setChosen] = useState<Region>();
  const region = chosen ?? mainRegion(overview);
  const words = q.trim().toLowerCase();
  const { products, variants } = overview;
  const found = products.filter(({ id, title }) =>
    [
      title,
      ...variants
        .filter(({ productId }) => productId === id)
        .flatMap((variant) => [variant.title, variant.sku ?? ""]),
    ].some((text) => text.toLowerCase().includes(words)),
  );

  if (!products.length) {
    return <Empty title={t("store.product.none")} help={t("store.product.noneHelp")} />;
  }
  return (
    <>
      <div className="mt-4 flex flex-wrap gap-2 px-5 lg:px-8">
        <div className="min-w-0 flex-[1_1_13rem]">
          <SearchInput label={t("store.product.search")} value={q} onChange={setQ} />
        </div>
        {region && regions.length > 1 && (
          <div className="flex-[0_0_9.5rem] max-sm:grow">
            <RegionSelect
              aria-label={t("store.region.show")}
              regions={regions}
              value={region}
              onChange={setChosen}
            />
          </div>
        )}
      </div>
      {found.length === 0 && (
        <Empty title={t("store.emptySearch")} help={t("store.emptySearchHelp")} />
      )}
      <ul className="mt-3 px-2 lg:px-5">
        {found.map((product) => (
          <li key={product.id}>
            <ProductRow overview={overview} product={product} region={region} />
          </li>
        ))}
      </ul>
    </>
  );
}

interface ProductRowProps {
  overview: Overview;
  product: Product;
  region: Region | undefined;
}

function ProductRow({ overview, product, region }: ProductRowProps) {
  const { t } = useTranslation();
  const [image] = product.images;
  const illustrated = overview.products.some(({ images }) => images.length > 0);
  const variants = overview.variants.filter(({ productId }) => productId === product.id);
  const goods = variants.filter(({ fulfilment }) => fulfilment.kind === "physical");
  const available = goods.reduce(
    (total, { id }) => total + (stockOf(overview, id)?.available ?? 0),
    0,
  );
  const amounts = region
    ? variants.flatMap(({ id }) => {
        const price = priceOf(overview, id, region);
        return price?.active ? [price.amount] : [];
      })
    : [];

  return (
    <Link
      to="/store/products/$product"
      params={{ product: product.id }}
      className="hover:bg-mist grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-lg px-3 py-3 transition-colors duration-150 sm:grid-cols-[minmax(0,1fr)_9rem_8.5rem]"
    >
      <span className="flex min-w-0 items-center gap-3">
        {image ? (
          <Thumbnail id={image} className="size-11" />
        ) : (
          illustrated && <span className="bg-mist size-11 shrink-0 rounded-md" />
        )}
        <span className="min-w-0">
          <span className="block truncate text-base font-medium">{product.title}</span>
          <span className="text-muted tabular-nums">
            {goods.length > 0
              ? t("store.product.stocked", { count: available })
              : t("store.product.variantCount", { count: variants.length })}
          </span>
        </span>
      </span>
      <span className="text-muted max-sm:order-last max-sm:col-span-2 sm:pt-0.5">
        <SaleMark state={productState(overview, product.id, region)} />
      </span>
      <span className="pt-0.5 text-right tabular-nums">
        {region && amounts.length > 0 && <PriceRange amounts={amounts} region={region} />}
      </span>
    </Link>
  );
}

function PriceRange({ amounts, region }: { amounts: readonly number[]; region: Region }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const lowest = Math.min(...amounts);
  const price = formatMoney(lowest, region.currency, locale);
  return amounts.some((amount) => amount !== lowest) ? t("store.product.from", { price }) : price;
}
