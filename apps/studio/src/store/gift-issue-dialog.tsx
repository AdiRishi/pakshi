import type { CommerceOverview as Overview } from "@pakshi/staff";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { addDays, startOfDay, useClock } from "../clock.ts";
import { Button } from "../components/button.tsx";
import { useCopy } from "../components/copy-button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { Field, TextField } from "../components/field.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { Select } from "../components/select.tsx";
import { UnitField } from "../components/unit-field.tsx";
import { isPast } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { currencyName, formatMoney, parseMoney } from "../money.ts";
import { mainRegion, maxName, newGiftCode, regionsOf } from "./catalogue.ts";
import { useSave, type Input } from "./data.ts";

type Issued = Input<"issueGiftCard">;

export function IssueGiftDialog({
  overview,
  onClose,
}: {
  overview: Overview;
  onClose: () => void;
}) {
  const [issued, setIssued] = useState<Issued>();
  if (issued) return <CodeDialog issued={issued} onClose={onClose} />;
  return <IssueForm overview={overview} onClose={onClose} onIssued={setIssued} />;
}

interface IssueFormProps {
  overview: Overview;
  onClose: () => void;
  onIssued: (issued: Issued) => void;
}

function IssueForm({ overview, onClose, onIssued }: IssueFormProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const currencies = [...new Set(regionsOf(overview).map(({ currency }) => currency))];
  // A retry after a lost reply has to send the same code.
  const [code] = useState(newGiftCode);
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState(mainRegion(overview)?.currency ?? "");
  const [value, setValue] = useState("");
  const [lastDay, setLastDay] = useState("");
  const [checked, setChecked] = useState(false);
  const { timeZone } = useClock();
  const save = useSave({
    operation: "issueGiftCard",
    send: (input: Issued, idempotencyKey) =>
      api.commerce("issueGiftCard", { ...input, idempotencyKey }),
    onSaved: onIssued,
  });
  const id = name.trim();
  const taken = !save.isPending && overview.giftCards.some((card) => card.id === id);
  const amount = parseMoney(value, currency);
  // The card works through the whole of its last day.
  const expiresAt = lastDay ? startOfDay(addDays(lastDay, 1), timeZone) - 1 : undefined;
  const past = expiresAt !== undefined && isPast(expiresAt);

  function nameProblem() {
    if (!id) return t("store.gift.nameRequired");
    return taken ? t("store.gift.taken") : undefined;
  }

  function submit() {
    setChecked(true);
    // An unanswered request may have issued this card, so the server decides on a retry.
    if (!id || (taken && !save.isError) || !amount || past) return;
    save.mutate({ id, code, currency, amount, ...(expiresAt !== undefined && { expiresAt }) });
  }

  return (
    <FormDialog
      title={t("store.gift.issue")}
      description={t("store.gift.issueHelp")}
      action={t("store.gift.create")}
      pending={save.isPending}
      problem={save.isError ? `${save.problem} ${t("store.gift.uncertain")}` : save.problem}
      onClose={onClose}
      onSubmit={submit}
    >
      <TextField
        label={t("store.gift.name")}
        help={t("store.gift.nameHelp")}
        value={name}
        maxLength={maxName}
        autoComplete="off"
        onChange={({ target }) => setName(target.value)}
        error={checked && !save.isError ? nameProblem() : undefined}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <UnitField
          label={t("store.gift.amount")}
          unit={currency}
          value={value}
          onChange={({ target }) => setValue(target.value)}
          error={checked && !amount ? t("store.gift.amountRequired") : undefined}
        />
        {currencies.length > 1 && (
          <Field label={t("store.region.currency")}>
            {(control) => (
              <Select
                {...control}
                value={currency}
                onChange={({ target }) => setCurrency(target.value)}
              >
                {currencies.map((option) => (
                  <option key={option} value={option}>
                    {currencyName(option, locale)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <TextField
          label={t("store.gift.lastDay")}
          type="date"
          help={t("store.gift.lastDayHelp")}
          value={lastDay}
          onChange={({ target }) => setLastDay(target.value)}
          error={checked && past ? t("store.gift.past") : undefined}
        />
      </div>
    </FormDialog>
  );
}

function CodeDialog({ issued, onClose }: { issued: Issued; onClose: () => void }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const { copied, copy } = useCopy(issued.code);
  return (
    <Dialog
      open
      modal="alert"
      onClose={onClose}
      title={t("store.gift.issued")}
      description={t("store.gift.issuedHelp")}
    >
      <output className="sr-only">{copied && t("common.copied")}</output>
      <div className="on-river bg-river mt-5 grid gap-8 rounded-xl p-5 text-white">
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-river-muted min-w-0 wrap-anywhere">{issued.id}</span>
          <span className="text-xl font-semibold tabular-nums">
            {formatMoney(issued.amount, issued.currency, locale)}
          </span>
        </div>
        <p className="text-lg font-medium tracking-wider tabular-nums select-all sm:text-xl">
          {issued.code}
        </p>
      </div>
      <DialogActions>
        <Button onClick={onClose}>{t("team.done")}</Button>
        <Button
          variant="primary"
          icon={copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          onClick={copy}
        >
          {t(copied ? "common.copied" : "store.gift.copy")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
