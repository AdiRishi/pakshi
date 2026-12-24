import type {
  AdjustGiftCard,
  AdjustStock,
  DeleteCategory,
  IssueGiftCard,
  SaveCategory,
  SaveDiscount,
  SavePrice,
  SaveProduct,
  SaveShipping,
  SaveTax,
  SaveVariant,
  SaveVariantResult,
} from "@pakshi/staff";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { once } from "../attempts.ts";
import { toasts } from "../components/toasts.tsx";

interface Writes {
  saveCategory: SaveCategory;
  deleteCategory: DeleteCategory;
  saveProduct: SaveProduct;
  saveVariant: SaveVariant;
  savePrice: SavePrice;
  saveTax: SaveTax;
  saveShipping: SaveShipping;
  saveDiscount: SaveDiscount;
  adjustStock: AdjustStock;
  issueGiftCard: IssueGiftCard;
  adjustGiftCard: AdjustGiftCard;
}

/** What staff decide in a write. Studio adds the idempotency key when it sends it. */
export type Input<Operation extends keyof Writes> = Omit<Writes[Operation], "idempotencyKey">;

const commerceKey = ["commerce"];

export const overviewQuery = queryOptions({
  queryKey: [...commerceKey, "overview"],
  queryFn: () => api.commerce("overview", null),
  refetchInterval: 60_000,
});

export const stockChangesQuery = (variantId: string) =>
  queryOptions({
    queryKey: [...commerceKey, "stock", variantId],
    queryFn: () => api.commerce("stockChanges", { variantId }),
  });

export const giftChangesQuery = (giftCardId: string) =>
  queryOptions({
    queryKey: [...commerceKey, "gift", giftCardId],
    queryFn: () => api.commerce("giftChanges", { giftCardId }),
  });

interface SaveOptions<Draft> {
  operation: string;
  send: (input: Draft, idempotencyKey: string) => Promise<SaveVariantResult>;
  /** Confirms the change in a toast. Leave it out when the screen itself shows the result. */
  done?: string;
  onSaved: (input: Draft) => void;
}

export function useSave<Draft>({ operation, send, done, onSaved }: SaveOptions<Draft>) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (input: Draft) => once(operation, input, send),
    onSuccess: async ({ status }, input) => {
      if (status === "saved") {
        if (done) toasts.add({ title: done });
        onSaved(input);
      }
      await client.invalidateQueries({ queryKey: commerceKey });
    },
  });

  function problem() {
    if (save.error) return describeError(t, save.error);
    switch (save.data?.status) {
      case "conflict":
        return t("store.conflict");
      case "invalid":
        return t("store.invalid");
      default:
        return undefined;
    }
  }
  return { ...save, problem: problem(), conflicted: save.data?.status === "conflict" };
}

interface Reviewed<Fields> {
  fields: Fields;
  /** Null for something nobody has saved yet. */
  revision: string | null;
}

/**
 * Holds what a member typed over the version they reviewed. After a conflict, the fields they left
 * alone take the colleague's values, and the next save covers the newer version.
 */
export function useEdits<Fields extends object>(latest: Reviewed<Fields>, conflicted: boolean) {
  const [base, setBase] = useState(latest);
  const [edits, setEdits] = useState<Partial<Fields>>({});
  const [checked, setChecked] = useState(false);
  if (conflicted && latest.revision !== base.revision) setBase(latest);
  return {
    fields: { ...base.fields, ...edits },
    revision: base.revision,
    edit: (change: Partial<Fields>) => setEdits((current) => ({ ...current, ...change })),
    /** Nothing is marked until the member tries to save. */
    checked,
    check: () => setChecked(true),
  };
}
