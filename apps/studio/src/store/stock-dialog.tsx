import type { CommerceOverview as Overview, Variant } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { TextField } from "../components/field.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { Segments } from "../components/segments.tsx";
import { useLocale } from "../i18n/index.ts";
import { parseDecimal } from "../money.ts";
import { maxName, stockOf } from "./catalogue.ts";
import { Changes } from "./changes.tsx";
import { stockChangesQuery, useSave, type Input } from "./data.ts";

type Movement = "received" | "removed" | "counted";

interface StockDialogProps {
  overview: Overview;
  variant: Variant;
  onClose: () => void;
}

export function StockDialog({ overview, variant, onClose }: StockDialogProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const product = overview.products.find(({ id }) => id === variant.productId);
  const history = useQuery(stockChangesQuery(variant.id));
  // The count belongs to the stock the member saw when the dialog opened or last conflicted.
  const latest = stockOf(overview, variant.id);
  const [reviewed, setReviewed] = useState(latest);
  const { onHand = 0, held = 0 } = reviewed ?? {};
  const [movement, setMovement] = useState<Movement>("received");
  const [quantity, setQuantity] = useState("");
  const [typedReason, setTypedReason] = useState<string>();
  const [checked, setChecked] = useState(false);
  const save = useSave({
    operation: "adjustStock",
    send: (input: Input<"adjustStock">, idempotencyKey) =>
      api.commerce("adjustStock", { ...input, idempotencyKey }),
    done: t("store.stock.saved"),
    onSaved: onClose,
  });
  if (save.conflicted && latest?.revision !== reviewed?.revision) setReviewed(latest);

  const units = parseDecimal(quantity, 0);
  const reason = (typedReason ?? t(`store.stock.reason.${movement}`)).trim();
  const next =
    units === undefined
      ? undefined
      : movement === "counted"
        ? units
        : onHand + (movement === "received" ? units : -units);

  function problem() {
    if (units === undefined) return t("store.stock.quantityRequired");
    if (next === onHand) return t("store.stock.unchanged", { count: onHand });
    if (next !== undefined && next < held) return t("store.stock.belowHeld", { count: held });
    return undefined;
  }
  const quantityProblem = problem();

  function submit() {
    setChecked(true);
    if (quantityProblem || next === undefined || !reason) return;
    save.mutate({
      variantId: variant.id,
      delta: next - onHand,
      reason,
      revision: reviewed?.revision ?? null,
    });
  }

  return (
    <FormDialog
      title={t("store.stock.adjust")}
      description={product ? `${product.title}, ${variant.title}` : variant.title}
      action={t("store.stock.save")}
      pending={save.isPending}
      problem={save.problem}
      onClose={onClose}
      onSubmit={submit}
      after={
        <Changes
          query={history}
          format={(delta) =>
            new Intl.NumberFormat(locale, { signDisplay: "exceptZero" }).format(delta)
          }
        />
      }
    >
      <Segments
        label={t("store.stock.movement")}
        value={movement}
        onChange={setMovement}
        options={[
          { value: "received", label: t("store.stock.received") },
          { value: "removed", label: t("store.stock.removed") },
          { value: "counted", label: t("store.stock.counted") },
        ]}
      />
      <TextField
        label={t(movement === "counted" ? "store.stock.countedQuantity" : "store.stock.quantity")}
        inputMode="numeric"
        autoComplete="off"
        value={quantity}
        onChange={({ target }) => setQuantity(target.value)}
        help={
          next === undefined || quantityProblem
            ? t("store.stock.now", { count: onHand })
            : t("store.stock.after", { count: next, before: onHand })
        }
        error={checked ? quantityProblem : undefined}
      />
      <TextField
        label={t("store.reason")}
        value={typedReason ?? t(`store.stock.reason.${movement}`)}
        maxLength={maxName}
        onChange={({ target }) => setTypedReason(target.value)}
        error={checked && !reason ? t("store.reasonRequired") : undefined}
      />
    </FormDialog>
  );
}
