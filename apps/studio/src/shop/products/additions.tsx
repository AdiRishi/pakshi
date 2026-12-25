import { productsCollection } from "@repo/definition";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Copy } from "lucide-react";
import { lazy, type ComponentType } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../../api.ts";
import { MenuItem } from "../../components/menu.tsx";
import { toasts } from "../../components/toasts.tsx";
import { refreshLists } from "../../content/data.ts";
import { useExplain } from "../../errors.ts";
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
  /** More items for the menu of an entry. `save` says whether the draft could be saved. */
  readonly Actions: ComponentType<{ id: string; save: () => Promise<boolean> }>;
}

const nothing: Additions = { fields: {}, useColumns: () => [], Actions: () => null };
const forProducts: Additions = {
  fields: {
    variants: lazy(async () => ({
      default: (await loadPart(() => import("./product-variants.tsx"))).ProductVariants,
    })),
  },
  useColumns: (rows) => [useStockColumn(rows)],
  Actions: CopyProduct,
};

export const additionsTo = (collection: string) =>
  collection === productsCollection ? forProducts : nothing;

/** Makes another product like this one, and opens it. */
function CopyProduct({ id: product, save }: { id: string; save: () => Promise<boolean> }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const explain = useExplain();
  const copy = useMutation({
    mutationFn: async () => {
      if (!(await save())) return;
      const id = crypto.randomUUID();
      await api.call("shop.copy_product", { product, copy: id });
      toasts.add({ title: t("product.copied"), description: t("product.copiedHelp") });
      await navigate({
        to: "/content/$collection/$id",
        params: { collection: productsCollection, id },
      });
      await refreshLists(client);
    },
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
  });
  return (
    <MenuItem onClick={() => copy.mutate()}>
      <Copy aria-hidden />
      {t("product.copy")}
    </MenuItem>
  );
}
