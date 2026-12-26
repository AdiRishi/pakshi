import { productsCollection } from "@repo/definition";
import { lazy, type ComponentType } from "react";

import { api } from "../../api.ts";
import type { EditProps } from "../../fields/edit.tsx";
import type { Values } from "../../fields/values.ts";
import type { Column } from "../../listing/table.tsx";
import { loadPart } from "../../shell/part.ts";
import { useStockColumn } from "./stock-column.ts";

/** What a feature adds to the pages of the entries that belong to it. */
interface Additions {
  /** Shows a field in another way than its kind says. */
  readonly fields: Readonly<
    Record<string, ComponentType<EditProps & { id: string; values: Values }>>
  >;
  readonly useColumns: <Row extends { readonly id: string }>(
    rows: readonly Row[],
  ) => readonly Column<Row>[];
  /** Copies an entry with more than its fields, such as the stock of a product. */
  readonly copyEntry?: (id: string, copy: string) => Promise<null>;
}

const nothing: Additions = { fields: {}, useColumns: () => [] };
const forProducts: Additions = {
  fields: {
    variants: lazy(async () => ({
      default: (await loadPart(() => import("./product-variants.tsx"))).ProductVariants,
    })),
  },
  useColumns: (rows) => [useStockColumn(rows)],
  copyEntry: (product, copy) => api.call("shop.copy_product", { product, copy }),
};

export const additionsTo = (collection: string) =>
  collection === productsCollection ? forProducts : nothing;
