import type { GiftCard } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Checkbox } from "../components/checkbox.tsx";
import { TextField } from "../components/field.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { Segments } from "../components/segments.tsx";
import { UnitField } from "../components/unit-field.tsx";
import { useLocale } from "../i18n/index.ts";
import { formatMoney, parseMoney } from "../money.ts";
import { maxName } from "./catalogue.ts";
import { Changes } from "./changes.tsx";
import { giftChangesQuery, useSave, type Input } from "./data.ts";

export function AdjustGiftDialog({ card, onClose }: { card: GiftCard; onClose: () => void }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const history = useQuery(giftChangesQuery(card.id));
  const [reviewed, setReviewed] = useState(card);
  const [direction, setDirection] = useState<"add" | "remove">("add");
  const [value, setValue] = useState("");
  const [chosenActive, setChosenActive] = useState<boolean>();
  const [typedReason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const save = useSave({
    operation: "adjustGiftCard",
    send: (input: Input<"adjustGiftCard">, idempotencyKey) =>
      api.commerce("adjustGiftCard", { ...input, idempotencyKey }),
    done: t("store.gift.saved"),
    onSaved: onClose,
  });
  if (save.conflicted && card.revision !== reviewed.revision) setReviewed(card);

  const { id, currency, available, balance } = reviewed;
  const active = chosenActive ?? reviewed.active;
  const money = (amount: number) => formatMoney(amount, currency, locale);
  const amount = value.trim() ? parseMoney(value, currency) : 0;
  const delta = amount && direction === "remove" ? -amount : amount;
  const reason = typedReason.trim();

  function amountProblem() {
    if (delta === undefined) return t("store.amountRequired");
    if (delta < 0 && -delta > available)
      return t("store.gift.tooMuch", { amount: money(available) });
    if (delta === 0 && active === reviewed.active) return t("store.gift.unchanged");
    return undefined;
  }
  const problem = amountProblem();

  function submit() {
    setChecked(true);
    if (problem || delta === undefined || !reason) return;
    save.mutate({ giftCardId: id, delta, active, reason, revision: reviewed.revision });
  }

  return (
    <FormDialog
      title={id}
      description={t("store.gift.balance", { amount: money(balance) })}
      action={t("store.gift.save")}
      pending={save.isPending}
      problem={save.problem}
      onClose={onClose}
      onSubmit={submit}
      after={
        <Changes
          query={history}
          format={(change) => formatMoney(change, currency, locale, "exceptZero")}
        />
      }
    >
      <Segments
        label={t("store.gift.direction")}
        value={direction}
        onChange={setDirection}
        options={[
          { value: "add", label: t("store.gift.add") },
          { value: "remove", label: t("store.gift.remove") },
        ]}
      />
      <UnitField
        label={t("store.gift.change")}
        unit={currency}
        value={value}
        onChange={({ target }) => setValue(target.value)}
        help={
          delta && !problem
            ? t("store.gift.after", { amount: money(balance + delta) })
            : t("store.gift.changeHelp")
        }
        error={checked ? problem : undefined}
      />
      <Checkbox
        label={t("store.gift.active")}
        help={t("store.gift.activeHelp")}
        checked={active}
        onChange={setChosenActive}
      />
      <TextField
        label={t("store.reason")}
        help={t("store.gift.reasonHelp")}
        value={typedReason}
        maxLength={maxName}
        onChange={({ target }) => setReason(target.value)}
        error={checked && !reason ? t("store.reasonRequired") : undefined}
      />
    </FormDialog>
  );
}
