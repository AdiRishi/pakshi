import type { ShippingRule } from "@pakshi/staff";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Checkbox } from "../components/checkbox.tsx";
import { TextField } from "../components/field.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { Segments } from "../components/segments.tsx";
import { UnitField } from "../components/unit-field.tsx";
import { moneyInput, parseMoney } from "../money.ts";
import { maxName, newId, regionName, type RegionRules } from "./catalogue.ts";
import { useEdits, useSave, type Input } from "./data.ts";

interface ShippingDialogProps {
  region: RegionRules;
  /** Missing for a new delivery method. */
  method: ShippingRule | undefined;
  onClose: () => void;
}

export function ShippingDialog({ region, method, onClose }: ShippingDialogProps) {
  const { t } = useTranslation();
  const { market, currency, shipping } = region;
  const save = useSave({
    operation: "saveShipping",
    send: (input: Input<"saveShipping">, idempotencyKey) =>
      api.commerce("saveShipping", { ...input, idempotencyKey }),
    done: t("store.shipping.saved"),
    onSaved: onClose,
  });
  const { fields, revision, edit, checked, check } = useEdits(
    {
      fields: {
        kind: method?.kind ?? "shipping",
        label: method?.label ?? "",
        amount: method ? moneyInput(method.amount, currency) : "",
        freeAbove: method?.freeAbove === undefined ? "" : moneyInput(method.freeAbove, currency),
        active: method?.active ?? true,
      },
      revision: method?.revision ?? null,
    },
    save.conflicted,
  );
  const { kind, active } = fields;
  const label = fields.label.trim();
  const amount = parseMoney(fields.amount, currency);
  const threshold = fields.freeAbove.trim();
  const freeAbove = threshold ? parseMoney(threshold, currency) : undefined;
  const validThreshold = !threshold || freeAbove !== undefined;

  function submit() {
    check();
    if (!label || amount === undefined || !validThreshold) return;
    save.mutate({
      id: method?.id ?? newId(label, shipping),
      market,
      currency,
      kind,
      label,
      amount,
      ...(freeAbove !== undefined && { freeAbove }),
      active,
      revision,
    });
  }

  return (
    <FormDialog
      title={t(method ? "store.shipping.edit" : "store.shipping.add")}
      description={regionName(region)}
      action={t(method ? "store.save" : "store.shipping.create")}
      pending={save.isPending}
      problem={save.problem}
      onClose={onClose}
      onSubmit={submit}
    >
      <Segments
        label={t("store.shipping.kind")}
        value={kind}
        onChange={(next) => edit({ kind: next })}
        options={[
          { value: "shipping", label: t("store.shipping.shipping") },
          { value: "collection", label: t("store.shipping.collection") },
        ]}
      />
      <TextField
        label={t("store.shipping.label")}
        help={t(
          kind === "collection" ? "store.shipping.collectionHelp" : "store.shipping.shippingHelp",
        )}
        value={fields.label}
        maxLength={maxName}
        autoComplete="off"
        onChange={({ target }) => edit({ label: target.value })}
        error={checked && !label ? t("store.shipping.labelRequired") : undefined}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <UnitField
          label={t("store.shipping.fee")}
          help={t("store.shipping.feeHelp")}
          unit={currency}
          value={fields.amount}
          onChange={({ target }) => edit({ amount: target.value })}
          error={checked && amount === undefined ? t("store.amountRequired") : undefined}
        />
        <UnitField
          label={t("store.shipping.freeAbove")}
          tag={t("common.optional")}
          help={t("store.shipping.freeAboveHelp")}
          unit={currency}
          value={fields.freeAbove}
          onChange={({ target }) => edit({ freeAbove: target.value })}
          error={checked && !validThreshold ? t("store.amountRequired") : undefined}
        />
      </div>
      <Checkbox
        label={t("store.shipping.active")}
        checked={active}
        onChange={(next) => edit({ active: next })}
      />
    </FormDialog>
  );
}
