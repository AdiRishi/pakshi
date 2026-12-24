import type { CommerceOverview as Overview, Product, Variant } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronRight, LockKeyholeOpen, Package, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../components/button.tsx";
import { CopyButton } from "../components/copy-button.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { useLocale } from "../i18n/index.ts";
import { Thumbnail } from "../images/photo.tsx";
import { formatMoney } from "../money.ts";
import { ArrangeButton } from "./arrange.tsx";
import {
  priceOf,
  regionKey,
  regionName,
  regionsOf,
  stockOf,
  variantState,
  type Region,
} from "./catalogue.ts";
import { overviewQuery } from "./data.ts";
import { PriceDialog } from "./price-dialog.tsx";
import { ProductDialog } from "./product-dialog.tsx";
import { SaleMark } from "./sale-mark.tsx";
import { StockDialog } from "./stock-dialog.tsx";
import { VariantDialog } from "./variant-dialog.tsx";

export function ProductPage() {
  const { t } = useTranslation();
  const { product: id } = useParams({ from: "/store/products/$product" });
  const { data: overview, ...query } = useQuery(overviewQuery);
  if (!overview) {
    return query.isError ? (
      <LoadFailed error={query.error} retry={() => query.refetch()} />
    ) : (
      <div className="mx-auto max-w-3xl">
        <Loading rows={6} />
      </div>
    );
  }
  const product = overview.products.find((item) => item.id === id);
  if (!product) return <Empty title={t("error.notFound")} help={t("error.missing")} />;
  return <Details overview={overview} product={product} />;
}

function Details({ overview, product }: { overview: Overview; product: Product }) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<"product" | "variant">();
  const variants = overview.variants.filter(({ productId }) => productId === product.id);

  return (
    <div className="h-full overflow-y-auto">
      <title>{product.title}</title>
      <div className="mx-auto max-w-3xl px-5 pt-4 pb-16 lg:px-8 lg:pt-8">
        <header>
          <Link
            to="/store/products"
            className="text-muted hover:text-ink inline-flex items-center gap-1"
          >
            {t("store.sections.products")}
            <ChevronRight aria-hidden className="size-3.5" />
          </Link>
          <div className="flex items-start gap-4">
            <h1 className="min-w-0 flex-1 text-xl wrap-anywhere lg:text-2xl">{product.title}</h1>
            <Button icon={<Pencil aria-hidden />} onClick={() => setDialog("product")}>
              {t("store.product.edit")}
            </Button>
          </div>
          {!product.active && <p className="text-muted mt-2">{t("store.product.hidden")}</p>}
          {product.categories.length > 0 && (
            <p className="text-muted mt-2">
              {overview.categories
                .filter(({ id }) => product.categories.includes(id))
                .map(({ title }) => title)
                .join(", ")}
            </p>
          )}
          {product.description && (
            <p className="mt-2 max-w-prose wrap-anywhere whitespace-pre-line">
              {product.description}
            </p>
          )}
          {product.images.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2">
              {product.images.map((id) => (
                <Thumbnail key={id} id={id} className="size-20" />
              ))}
            </div>
          )}
        </header>

        <section className="mt-9">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-lg">{t("store.variant.title")}</h2>
            <div className="flex flex-wrap justify-end gap-2">
              <ArrangeButton kind="variants" items={variants} />
              <Button icon={<Plus aria-hidden />} onClick={() => setDialog("variant")}>
                {t("store.variant.add")}
              </Button>
            </div>
          </div>
          {!variants.length && (
            <p className="text-muted mt-2 max-w-prose text-pretty">{t("store.variant.none")}</p>
          )}
          <ul className="divide-line mt-2 divide-y">
            {variants.map((variant) => (
              <li key={variant.id} className="py-5">
                <VariantDetails overview={overview} variant={variant} />
              </li>
            ))}
          </ul>
        </section>
      </div>
      {dialog === "product" && (
        <ProductDialog overview={overview} product={product} onClose={() => setDialog(undefined)} />
      )}
      {dialog === "variant" && (
        <VariantDialog
          overview={overview}
          product={product}
          variant={undefined}
          onClose={() => setDialog(undefined)}
        />
      )}
    </div>
  );
}

type VariantPanel = { kind: "variant" | "stock" } | { kind: "price"; region: Region };

function VariantDetails({ overview, variant }: { overview: Overview; variant: Variant }) {
  const { t } = useTranslation();
  const [panel, setPanel] = useState<VariantPanel>();
  const regions = regionsOf(overview);
  const { id, title, fulfilment } = variant;
  const product = overview.products.find((item) => item.id === variant.productId);
  const stock = stockOf(overview, id);
  const close = () => setPanel(undefined);

  return (
    <>
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="bg-mist text-muted grid size-9 shrink-0 place-items-center rounded-lg [&_svg]:size-4"
        >
          {fulfilment.kind === "physical" ? <Package /> : <LockKeyholeOpen />}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base wrap-anywhere">{title}</h3>
          <div className="text-muted flex flex-wrap items-center gap-x-2">
            {fulfilment.kind === "physical" ? (
              <button
                type="button"
                onClick={() => setPanel({ kind: "stock" })}
                className="text-ink decoration-control hover:decoration-ink min-h-8 tabular-nums underline underline-offset-4"
              >
                {t("store.stock.available", { count: stock?.available ?? 0 })}
              </button>
            ) : (
              <span className="flex min-h-8 items-center wrap-anywhere">
                {t("store.variant.unlocks", { resource: fulfilment.resource })}
              </span>
            )}
            {!variant.active && <span>{t("store.variant.hidden")}</span>}
            {variant.sku !== undefined && (
              <span className="flex min-h-8 items-center wrap-anywhere">{variant.sku}</span>
            )}
            <span className="flex min-w-0 items-center">
              <span className="truncate">{t("store.id", { id })}</span>
              <CopyButton text={id} label={t("store.copyId")} />
            </span>
          </div>
        </div>
        <IconButton
          label={t("store.variant.editNamed", { title })}
          onClick={() => setPanel({ kind: "variant" })}
        >
          <Pencil aria-hidden />
        </IconButton>
      </div>

      {regions.length ? (
        <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {regions.map((region) => (
            <li key={regionKey(region)}>
              <PriceTile
                overview={overview}
                variant={variant}
                region={region}
                onEdit={() => setPanel({ kind: "price", region })}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3">
          <Link
            to="/store/regions"
            className="text-mint-ink decoration-mint-ink/40 hover:decoration-mint-ink font-medium underline underline-offset-4"
          >
            {t("store.price.needsRegion")}
          </Link>
        </p>
      )}

      {panel?.kind === "variant" && product && (
        <VariantDialog overview={overview} product={product} variant={variant} onClose={close} />
      )}
      {panel?.kind === "stock" && (
        <StockDialog overview={overview} variant={variant} onClose={close} />
      )}
      {panel?.kind === "price" && (
        <PriceDialog
          variant={variant}
          region={panel.region}
          price={priceOf(overview, id, panel.region)}
          onClose={close}
        />
      )}
    </>
  );
}

interface PriceTileProps {
  overview: Overview;
  variant: Variant;
  region: Region;
  onEdit: () => void;
}

function PriceTile({ overview, variant, region, onEdit }: PriceTileProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const price = priceOf(overview, variant.id, region);
  return (
    <button
      type="button"
      onClick={onEdit}
      className="ring-control/40 hover:ring-control hover:bg-mist grid h-full w-full content-start gap-0.5 rounded-lg px-3 py-2.5 text-left ring-1 transition-colors duration-150 ring-inset"
    >
      <span className="text-muted truncate">{regionName(region)}</span>
      <span className="text-base font-medium tabular-nums">
        {price ? formatMoney(price.amount, region.currency, locale) : t("store.price.add")}
      </span>
      {price && (
        <span className="text-muted">
          <SaleMark state={variantState(overview, variant, region)} />
        </span>
      )}
    </button>
  );
}
