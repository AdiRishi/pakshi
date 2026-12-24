import type { Price, Variant } from "@pakshi/staff";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Checkbox } from "../components/checkbox.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { UnitField } from "../components/unit-field.tsx";
import { moneyInput, parseMoney } from "../money.ts";
import { regionName, type Region } from "./catalogue.ts";
import { useEdits, useSave, type Input } from "./data.ts";

interface PriceDialogProps {
  variant: Variant;
  region: Region;
  /** Missing while the variant has no price in this region. */
  price: Price | undefined;
  onClose: () => void;
}

export function PriceDialog({ variant, region, price, onClose }: PriceDialogProps) {
  const { t } = useTranslation();
  const { market, currency } = region;
  const save = useSave({
    operation: "savePrice",
    send: (input: Input<"savePrice">, idempotencyKey) =>
      api.commerce("savePrice", { ...input, idempotencyKey }),
    done: t("store.price.saved"),
    onSaved: onClose,
  });
  const { fields, revision, edit, checked, check } = useEdits(
    {
      fields: {
        amount: price ? moneyInput(price.amount, currency) : "",
        active: price?.active ?? true,
      },
      revision: price?.revision ?? null,
    },
    save.conflicted,
  );
  const amount = parseMoney(fields.amount, currency);

  function submit() {
    check();
    if (!amount) return;
    save.mutate({
      variantId: variant.id,
      market,
      currency,
      amount,
      active: fields.active,
      revision,
    });
  }

  return (
    <FormDialog
      title={t("store.price.title", { region: regionName(region) })}
      description={variant.title}
      action={t("store.price.save")}
      pending={save.isPending}
      problem={save.problem}
      onClose={onClose}
      onSubmit={submit}
    >
      <UnitField
        label={t("store.price.amount")}
        help={t("store.price.help")}
        unit={currency}
        value={fields.amount}
        onChange={({ target }) => edit({ amount: target.value })}
        error={checked && !amount ? t("store.price.required") : undefined}
      />
      <Checkbox
        label={t("store.price.active")}
        checked={fields.active}
        onChange={(active) => edit({ active })}
      />
    </FormDialog>
  );
}
