import type { StaffOrder as Order } from "@pakshi/staff";
import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { IconButton } from "../components/button.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { useChange } from "./change-dialogs.tsx";
import { returnable } from "./workflow.ts";

export function ReturnDialog({ order, onClose }: { order: Order; onClose: () => void }) {
  const { t } = useTranslation();
  const change = useChange({ order, onClose });
  const [counts, setCounts] = useState<Readonly<Partial<Record<string, number>>>>({});
  const [checked, setChecked] = useState(false);
  const { orderId, revision } = change.order;
  const goods = returnable(change.order);
  const lines = goods.flatMap(({ variantId, left }) => {
    const quantity = Math.min(counts[variantId] ?? 0, left);
    return quantity ? [{ variantId, quantity }] : [];
  });

  return (
    <FormDialog
      title={t("orders.return.title")}
      description={t(
        order.terms.stockedBy === null ? "orders.return.help" : "orders.return.stockedHelp",
      )}
      action={t("orders.action.return")}
      pending={change.isPending}
      problem={change.problem}
      onClose={onClose}
      onSubmit={() => {
        setChecked(true);
        if (lines.length) change.mutate({ orderId, revision, action: "return", lines });
      }}
    >
      <ul className="divide-line -my-3 divide-y">
        {goods.map(({ variantId, title, variantTitle, sku, left }) => {
          const count = Math.min(counts[variantId] ?? 0, left);
          const name = variantTitle ? `${title}, ${variantTitle}` : title;
          const set = (next: number) => setCounts({ ...counts, [variantId]: next });
          return (
            <li key={variantId} className="flex items-center gap-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium wrap-anywhere">{title}</p>
                <p className="text-muted wrap-anywhere">
                  {[variantTitle, sku, t("orders.return.left", { count: left })]
                    .filter(Boolean)
                    .join(", ")}
                </p>
              </div>
              <fieldset className="flex items-center" aria-label={name}>
                <IconButton
                  label={t("orders.return.fewer", { name })}
                  disabled={count === 0}
                  focusableWhenDisabled
                  onClick={() => set(count - 1)}
                >
                  <Minus aria-hidden />
                </IconButton>
                <output className="w-8 text-center text-base font-medium tabular-nums">
                  {count}
                </output>
                <IconButton
                  label={t("orders.return.more", { name })}
                  disabled={count === left}
                  focusableWhenDisabled
                  onClick={() => set(count + 1)}
                >
                  <Plus aria-hidden />
                </IconButton>
              </fieldset>
            </li>
          );
        })}
      </ul>
      {checked && !lines.length && (
        <p role="alert" className="text-danger">
          {t("orders.return.required")}
        </p>
      )}
    </FormDialog>
  );
}
