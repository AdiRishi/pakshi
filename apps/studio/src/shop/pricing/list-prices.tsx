import { nameOfThing } from "@repo/definition/values";
import {
  Button,
  DataTable,
  Fields,
  Mark,
  MoneyField,
  Notice,
  NumberField,
  PickSeveralField,
  toast,
  useFormat,
  type Found,
  type useForm,
  type ListView,
} from "@repo/ui";
import { X } from "lucide-react";
import { useRef, useState } from "react";

import type { Answer } from "../../api.ts";
import { useExplain } from "../../errors.ts";
import { useWords } from "../../i18n/words.ts";
import { findVariants, mostPrices, type PricedVariant } from "./data.ts";
import { fieldOf, type ListValues } from "./list-fields.ts";
import { words } from "./list-words.ts";
import { percentBelow, reducedBy } from "./rules.ts";

/** So many inputs are still quick to draw. */
const rowsAtOnce = 25;
/** So many a page of the search reads. */
const variantsAtOnce = 200;
/** A result adds what its own search found, also while somebody already looks for something else. */
interface Result {
  readonly product: string;
  readonly search: string;
}
const valueOf = ({ product, search }: Result) => `${search}\n${product}`;
function partsOf(value: string): Result {
  const [search = "", product = ""] = value.split("\n");
  return { product, search };
}
const noPages = () => ({ cursors: [null], seen: new Set<string>() });
const start: ListView = { id: "all", search: "", filters: {}, sort: null, columns: null };

interface PricesOfListProps {
  form: ReturnType<typeof useForm<ListValues>>;
  /** Those that the list has, with their regular prices. */
  rows: readonly PricedVariant[];
  market: string;
  currency: string;
  onAdd: (variants: readonly PricedVariant[]) => void;
}

/** The products of a list, each with its price in it. */
export function PricesOfList({ form, rows, market, currency, onAdd }: PricesOfListProps) {
  const text = useWords(words);
  const explain = useExplain();
  const { money, number } = useFormat();
  const [percent, setPercent] = useState<number | null>(null);
  const [note, setNote] = useState<string>();
  const [view, setView] = useState(start);
  const [page, setPage] = useState(0);
  // A row stays while somebody types its price, so a view keeps what it had when it was opened.
  const [kept, setKept] = useState<ReadonlySet<string>>();
  // Where each page of the search starts, and the products that the pages before it had.
  const pagesFound = useRef<{ cursors: (string | null)[]; seen: Set<string> }>(noPages());

  const priceOf = ({ variant }: PricedVariant) => form.values[fieldOf(variant)] ?? null;
  const regularOf = ({ price }: PricedVariant) => price?.$money[0] ?? null;
  const empty = rows.filter((row) => priceOf(row) === null);
  const notLower = rows.filter((row) => {
    const [price, regular] = [priceOf(row), regularOf(row)];
    return price !== null && regular !== null && price >= regular;
  });

  const typed = view.search.trim().toLocaleLowerCase();
  const matching = rows
    .filter(({ variant }) => kept?.has(variant) ?? true)
    .filter((row) => nameOfThing(row).toLocaleLowerCase().includes(typed))
    .map((row) => ({ ...row, id: row.variant }));
  const pageNow = Math.min(page, Math.max(0, Math.ceil(matching.length / rowsAtOnce) - 1));
  const shown = matching.slice(pageNow * rowsAtOnce, (pageNow + 1) * rowsAtOnce);

  const room = mostPrices - rows.length;
  const isNew = (one: PricedVariant) =>
    one.price !== null && form.values[fieldOf(one.variant)] === undefined;
  function add(news: readonly PricedVariant[]) {
    setNote(news.length > room ? text.onlyFirst(number(mostPrices)) : undefined);
    onAdd(news.slice(0, room));
  }
  async function addAll() {
    const news: PricedVariant[] = [];
    let cursor: string | null = null;
    do {
      const { items, nextCursor }: Answer<"pricing.variants"> = await findVariants(market, {
        cursor,
      });
      news.push(...items.filter(isNew));
      cursor = nextCursor;
      // One more than there is room for is enough to know that some stay out.
    } while (cursor !== null && news.length <= room);
    add(news);
  }
  async function addFound({ value, label }: Found) {
    const { items } = await findVariants(market, partsOf(value));
    if (items.some(({ price }) => price)) add(items.filter(isNew));
    else setNote(text.noPriceYet(label));
  }
  const reduce = (some: readonly PricedVariant[]) => () => {
    if (percent === null) return;
    for (const row of some) {
      const regular = regularOf(row);
      if (regular !== null) form.change(fieldOf(row.variant), reducedBy(percent, regular));
    }
  };
  const canReduce = percent !== null && percent >= 1 && percent <= 100;

  return (
    <Fields title={text.prices}>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-4">
        <div className="min-w-0 flex-1 basis-64">
          <PickSeveralField
            label={text.addProduct}
            // What somebody picks goes into the list below, so the field is empty again.
            value={[]}
            search={async (search, { signal, page: at }) => {
              if (at === 0) pagesFound.current = noPages();
              const { cursors, seen } = pagesFound.current;
              const { items, nextCursor } = await findVariants(
                market,
                { search, limit: variantsAtOnce, cursor: cursors[at] ?? null },
                signal,
              );
              cursors[at + 1] = nextCursor;
              // The variants of a product can be on two pages.
              const products = [...Map.groupBy(items, ({ product }) => product)].filter(
                ([product]) => !seen.has(product),
              );
              for (const [product] of products) seen.add(product);
              return {
                items: products.map(([product, variants]) => {
                  // The rest of the last one may be on the next page.
                  const isWhole = nextCursor === null || product !== items.at(-1)?.product;
                  const count = text.variants(variants.length, number(variants.length));
                  const hint = variants.some(({ price }) => price) ? count : text.noPrice;
                  return {
                    value: valueOf({ product, search }),
                    label: variants[0]?.title ?? "",
                    ...(isWhole && { hint }),
                  };
                }),
                hasMore: nextCursor !== null,
              };
            }}
            onChange={([chosen]) => {
              if (chosen) addFound(chosen).catch((error: Error) => toast.error(explain(error)));
            }}
          />
        </div>
        <Button label={text.addAll} onAction={addAll} />
      </div>
      {note !== undefined && <Notice tone="waiting">{note}</Notice>}
      {rows.length > 0 && (
        <div className="flex flex-wrap items-end gap-3">
          <NumberField
            label={text.percent}
            unit="%"
            min={1}
            max={100}
            value={percent}
            onChange={setPercent}
          />
          {empty.length > 0 && (
            <Button
              label={text.fillEmpty(empty.length, number(empty.length))}
              isDisabled={!canReduce}
              onAction={reduce(empty)}
            />
          )}
          {empty.length < rows.length && (
            <Button
              label={text.setAll(rows.length, number(rows.length))}
              isDisabled={!canReduce}
              onAction={reduce(rows)}
            />
          )}
        </div>
      )}
      {notLower.length > 0 && (
        <Notice tone="waiting">
          {text.notLowerNote(notLower.length, number(notLower.length))}
        </Notice>
      )}
      <DataTable
        label={text.prices}
        rows={shown}
        total={matching.length}
        title={{ name: "variant", label: text.variant, textOf: nameOfThing }}
        columns={[
          {
            name: "regular",
            label: text.regular,
            isNumber: true,
            onPhone: "below",
            cell: ({ price }) => price && money(...price.$money),
          },
          {
            name: "price",
            label: text.price,
            isNumber: true,
            onPhone: "beside",
            cell: (row) => (
              <div className="ms-auto w-32 text-start whitespace-normal">
                <MoneyField
                  label={text.priceOf(nameOfThing(row))}
                  isLabelHidden
                  currency={currency}
                  {...form.field(fieldOf(row.variant))}
                  value={priceOf(row)}
                />
              </div>
            ),
          },
          {
            name: "below",
            label: text.below,
            isNumber: true,
            onPhone: "below",
            cell: (row) => {
              const [price, regular] = [priceOf(row), regularOf(row)];
              if (price === null || regular === null) return null;
              return price < regular ? (
                text.percentBelow(number(percentBelow(price, regular)))
              ) : (
                <Mark tone="waiting">{text.notLower}</Mark>
              );
            },
          },
        ]}
        actionsOf={({ variant }) => [
          [
            {
              label: text.remove,
              icon: <X aria-hidden />,
              onAction: () => form.change(fieldOf(variant), undefined),
            },
          ],
        ]}
        search={text.searchPrices}
        view={view}
        onView={(next) => {
          if (next.id !== view.id) {
            const some = { empty, not_lower: notLower }[next.id];
            setKept(some && new Set(some.map(({ variant }) => variant)));
          }
          setView(next);
          setPage(0);
        }}
        views={[
          { id: "all", name: text.allPrices, view: {} },
          ...(empty.length || view.id === "empty"
            ? [{ id: "empty", name: text.emptyPrices, view: {}, count: empty.length }]
            : []),
          ...(notLower.length || view.id === "not_lower"
            ? [{ id: "not_lower", name: text.notLowerPrices, view: {}, count: notLower.length }]
            : []),
        ]}
        pages={{
          onPrevious: pageNow > 0 ? () => setPage(pageNow - 1) : undefined,
          onNext:
            (pageNow + 1) * rowsAtOnce < matching.length ? () => setPage(pageNow + 1) : undefined,
        }}
        empty={{ title: text.noPrices, text: text.noPricesWhy }}
      />
    </Fields>
  );
}
