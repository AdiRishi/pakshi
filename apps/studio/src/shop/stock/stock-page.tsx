import { productsCollection } from "@repo/definition";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ask } from "../../api.ts";
import { Segments } from "../../components/choices.tsx";
import { Select } from "../../components/select.tsx";
import { Empty, Loading, LoadFailed } from "../../components/states.tsx";
import { entriesQuery } from "../../content/data.ts";
import { linkClass } from "../../fields/show.tsx";
import { ListPage } from "../../listing/list-page.tsx";
import type { ListView } from "../../listing/view.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { useSite } from "../../shell/site.ts";
import { lowStockQuery, type Stock } from "../data.ts";
import { nameOfThing } from "../words.ts";
import { CountRow } from "./count-row.tsx";
import { SaveBar } from "./save-bar.tsx";
import { useCounting, type Counting } from "./use-counting.ts";

const route = getRouteApi("/studio/shop/stock");
const listClass = "divide-line border-line max-w-[44rem] divide-y border-y";
/** What some shops call nearly gone. */
const limits = [0, 1, 2, 3, 5, 10, 20];
const usualLimit = 3;
const limitKey = "pakshi.studio.low-stock";
const readLimit = () => {
  const kept = Number(localStorage.getItem(limitKey) ?? usualLimit);
  return limits.includes(kept) ? kept : usualLimit;
};

export function StockPage() {
  return useSite().shop ? <StockList /> : <NotFound />;
}

function StockList() {
  const view = route.useSearch();
  const navigate = useNavigate();
  const counting = useCounting();
  const onView = (change: Partial<ListView>) => {
    navigate({
      to: "/shop/stock",
      search: { ...view, ...change },
      replace: true,
      // What somebody typed stays, also for a row that isn't in view.
      ignoreBlocker: true,
    }).catch(reportError);
  };
  const props = { view, onView, counting };
  return view.show === "all" || view.q ? <Everything {...props} /> : <Nearly {...props} />;
}

interface StockListProps {
  view: ListView;
  onView: (change: Partial<ListView>) => void;
  counting: Counting;
}

function Shows({ isAll, onView }: Pick<StockListProps, "onView"> & { isAll: boolean }) {
  const { t } = useTranslation();
  return (
    <Segments
      label={t("listing.show")}
      value={isAll ? "all" : "low"}
      onChange={(next) => onView({ show: next === "all" ? "all" : undefined, q: undefined })}
      options={[
        { value: "low", label: t("stock.low") },
        { value: "all", label: t("stock.all") },
      ]}
    />
  );
}

/** What nobody can buy, and what they soon can't. */
function Nearly({ view, onView, counting }: StockListProps) {
  const { t } = useTranslation();
  const limit = Number(view.sort ?? readLimit());
  const query = useInfiniteQuery(lowStockQuery(limit));
  const rows = query.data ?? [];
  return (
    <ListPage
      title={t("menu.stock")}
      note={t("stock.help")}
      tabs={<Shows isAll={false} onView={onView} />}
      filters={
        <Select
          aria-label={t("stock.limitLabel")}
          value={limit}
          onChange={({ target }) => {
            localStorage.setItem(limitKey, target.value);
            onView({ sort: target.value });
          }}
        >
          {limits.map((one) => (
            <option key={one} value={one}>
              {t("stock.limit", { count: one })}
            </option>
          ))}
        </Select>
      }
      isPart
      view={view}
      onView={onView}
      query={query}
      isEmpty={rows.length === 0}
      empty={<Empty title={t("stock.enough")} help={t("stock.enoughHelp", { count: limit })} />}
    >
      <ul className={listClass}>
        {rows.map((stock) => (
          <CountRow
            key={stock.variant}
            name={nameOfThing(stock)}
            stock={stock}
            counting={counting}
          />
        ))}
      </ul>
      <SaveBar counting={counting} />
    </ListPage>
  );
}

/** All products by their name, to walk along the shelves with. */
function Everything({ view, onView, counting }: StockListProps) {
  const { t } = useTranslation();
  const { languages } = useSite();
  const query = useInfiniteQuery(
    entriesQuery(productsCollection, languages[0], "published", { q: view.q, sort: "title" }),
  );
  const pages = Map.groupBy(query.data?.items ?? [], (_, index) => Math.floor(index / 50));
  return (
    <ListPage
      title={t("menu.stock")}
      note={t("stock.help")}
      tabs={<Shows isAll onView={onView} />}
      isPart
      view={view}
      onView={onView}
      query={query}
      isEmpty={pages.size === 0}
      empty={<Empty title={t("stock.none")} />}
    >
      {[...pages].map(([page, products]) => (
        <Products key={page} products={products} counting={counting} />
      ))}
      <SaveBar counting={counting} />
    </ListPage>
  );
}

interface ProductsProps {
  products: readonly { readonly id: string; readonly title: string }[];
  counting: Counting;
}

function Products({ products, counting }: ProductsProps) {
  const query = useQuery(ask("shop.stock", { products: products.map(({ id }) => id) }));
  if (!query.data)
    return query.error ? (
      <LoadFailed error={query.error} retry={() => query.refetch()} />
    ) : (
      <Loading rows={6} />
    );
  const byProduct = Map.groupBy(
    query.data.filter(({ isOnSale }) => isOnSale),
    ({ product }) => product,
  );
  return products.map(({ id, title }) => (
    <Product key={id} id={id} title={title} stocks={byProduct.get(id) ?? []} counting={counting} />
  ));
}

function Product({
  id,
  title,
  stocks,
  counting,
}: {
  id: string;
  title: string;
  stocks: readonly Stock[];
  counting: Counting;
}) {
  const { t } = useTranslation();
  return (
    <section className="mb-7">
      <h2 className="mb-1.5 pl-2">
        <Link
          to="/content/$collection/$id"
          params={{ collection: productsCollection, id }}
          className={linkClass}
        >
          {title || t("common.untitled")}
        </Link>
      </h2>
      <ul className={listClass}>
        {stocks.map((stock) => (
          <CountRow
            key={stock.variant}
            name={Object.values(stock.options).join(", ") || t("stock.howMany")}
            stock={stock}
            counting={counting}
          />
        ))}
      </ul>
    </section>
  );
}
