import { categoriesCollection, productsCollection } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import type { Column, Filter, ListView } from "@repo/ui";
import { lazy, type ComponentType, type ReactNode } from "react";

import { api } from "../../api.ts";
import type { EditorWords } from "../../content/editor-words.ts";
import type { ListWords } from "../../content/list-words.ts";
import type { EditProps } from "../../fields/edit.tsx";
import type { Values } from "../../fields/values.ts";
import type { Language } from "../../i18n/index.ts";
import { loadPart } from "../../shell/part.ts";
import { asTree } from "./category-tree.ts";
import { useCountColumn } from "./count-column.ts";
import { categoryWords, listWords, pageWords } from "./list-words.ts";
import { useProductNumbers, type OwnNumbers } from "./numbers.tsx";
import { usePriceColumn } from "./price-column.tsx";
import { useStockColumn } from "./stock-column.ts";
import { useStockFilter } from "./stock-filter.ts";

/** What a feature adds to the pages of the entries that belong to it. */
interface Additions {
  /** Shows a field in another way than its kind says. */
  readonly fields: Readonly<
    Record<string, ComponentType<EditProps & { id: string; values: Values }>>
  >;
  readonly useColumns: <Row extends { readonly id: string; readonly title: string }>(
    rows: readonly Row[],
  ) => { columns: readonly Column<Row>[]; choice?: ReactNode; footer?: ReactNode };
  readonly useFilters: () => OwnFilters;
  /** The order of the whole list while nobody looks for something in it. */
  readonly arrange?: typeof asTree;
  /** What the list and the page say here in place of their usual words. */
  readonly words?: Readonly<Record<Language, Partial<ListWords>>>;
  /** What stands on the page beside the draft, and counts as soon as somebody saves it. */
  readonly useNumbers: (id: string, isOnline: boolean, values: Values) => OwnNumbers;
  readonly editorWords?: Readonly<Record<Language, Partial<EditorWords>>>;
  /** Copies an entry with more than its fields, such as the stock of a product. */
  readonly copyEntry?: (id: string, copy: string) => Promise<null>;
}

/** Filters that only the feature knows, and what each of its answers is for the server. */
interface OwnFilters {
  readonly filters: readonly Filter[];
  readonly whereOf: (filters: ListView["filters"]) => Readonly<Record<string, Json>>;
}

const noFilters: OwnFilters = { filters: [], whereOf: () => ({}) };
const noNumbers: OwnNumbers = {
  count: 0,
  isWrong: false,
  error: null,
  says: { waiting: "", save: "", savedFirst: "" },
  save: async () => true,
  wrap: (fields) => fields,
};
const nothing: Additions = {
  fields: {},
  useColumns: () => ({ columns: [] }),
  useFilters: () => noFilters,
  useNumbers: () => noNumbers,
};
const forProducts: Additions = {
  fields: {
    variants: lazy(async () => ({
      default: (await loadPart(() => import("./product-variants.tsx"))).ProductVariants,
    })),
  },
  useColumns: (rows) => {
    const prices = usePriceColumn(rows);
    return { ...prices, columns: [...prices.columns, ...useStockColumn(rows)] };
  },
  useFilters: useStockFilter,
  useNumbers: useProductNumbers,
  words: listWords,
  editorWords: pageWords,
  copyEntry: (product, copy) => api.call("shop.copy_product", { product, copy }),
};

const forCategories: Additions = {
  ...nothing,
  useColumns: (rows) => ({ columns: useCountColumn(rows) }),
  arrange: asTree,
  words: categoryWords,
};

const all = new Map([
  [productsCollection, forProducts],
  [categoriesCollection, forCategories],
]);
export const additionsTo = (collection: string) => all.get(collection) ?? nothing;
