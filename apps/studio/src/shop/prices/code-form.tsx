import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/button.tsx";
import { Choices } from "../../components/choices.tsx";
import { FormDialog } from "../../components/dialog.tsx";
import { TextField } from "../../components/field.tsx";
import { toasts } from "../../components/toasts.tsx";
import { useExplain } from "../../errors.ts";
import { addDays, fromLocalInput, toLocalInput } from "../../format/clock.ts";
import { AmountInput, type Amount } from "../../money/amount-input.tsx";
import { useClock } from "../../shell/site.ts";
import type { Code } from "../data.ts";
import { useShopCall } from "../use-shop-call.ts";

interface CodeFormProps {
  currency: string;
  /** Missing for a new one. */
  code?: Code;
  onClose: () => void;
}

const readWhole = (text: string, most = 1_000_000) => {
  const number = /^\d+$/u.test(text.trim()) ? Number(text) : 0;
  return number >= 1 && number <= most ? number : undefined;
};

/** What a discount code takes off, and who can use it. */
export function CodeForm({ currency, code, onClose }: CodeFormProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  const clock = useClock();
  const [name, setName] = useState(code?.code ?? "");
  const [kind, setKind] = useState<"percent" | "amount">(
    code && "amount" in code.takes ? "amount" : "percent",
  );
  const [percent, setPercent] = useState(
    code && "percent" in code.takes ? String(code.takes.percent) : "",
  );
  const [amount, setAmount] = useState<Amount>(
    code && "amount" in code.takes ? code.takes.amount : null,
  );
  const [least, setLeast] = useState<Amount>(code?.least ?? null);
  const dayOf = (time: number | null | undefined) =>
    time ? toLocalInput(time, clock).slice(0, 10) : "";
  const [first, setFirst] = useState(dayOf(code?.from));
  // It ends at the midnight after its last day.
  const [last, setLast] = useState(dayOf(code?.until && code.until - 1));
  const [most, setMost] = useState(code?.most ? String(code.most) : "");
  const [tried, setTried] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const save = useShopCall("shop.save_code", () => {
    toasts.add({ title: t("common.saved") });
    onClose();
  });

  const share = readWhole(percent, 100);
  const takes =
    kind === "percent" ? share && { percent: share } : amount && amount.$money[0] > 0 && { amount };
  const limit = most.trim() === "" ? null : readWhole(most);
  const isBackwards = first !== "" && last !== "" && last < first;
  const midnight = (day: string) =>
    day === "" ? null : (fromLocalInput(`${day}T00:00`, clock) ?? null);

  if (isDeleting && code) return <DeleteCode code={code} onClose={onClose} />;
  return (
    <FormDialog
      title={code ? t("codes.change", { code: code.code }) : t("codes.add")}
      description={t("codes.help")}
      action={t("common.save")}
      pending={save.isPending}
      problem={save.error ? explain(save.error) : undefined}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!name.trim() || !takes || least === undefined || limit === undefined) return;
        if (isBackwards) return;
        save.mutate({
          code: name.trim(),
          takes,
          least,
          from: midnight(first),
          until: midnight(last && addDays(last, 1)),
          most: limit,
          isNew: !code,
        });
      }}
    >
      {!code && (
        <TextField
          label={t("codes.code")}
          help={t("codes.codeHelp")}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={name}
          onChange={({ target }) => setName(target.value.toUpperCase())}
          error={tried && !name.trim() ? t("fields.required") : undefined}
        />
      )}
      <Choices
        label={t("codes.takes")}
        value={kind}
        onChange={setKind}
        options={[
          { value: "percent", label: t("codes.percent") },
          { value: "amount", label: t("codes.amount") },
        ]}
      />
      {kind === "percent" ? (
        <TextField
          label={t("codes.howManyPercent")}
          tag="%"
          inputMode="numeric"
          autoComplete="off"
          value={percent}
          onChange={({ target }) => setPercent(target.value)}
          error={tried && !share ? t("codes.percentWrong") : undefined}
        />
      ) : (
        <AmountInput
          label={t("codes.howMuch")}
          currency={currency}
          value={amount}
          onChange={setAmount}
          tried={tried}
          error={tried && !takes ? t("fields.aboveZero") : undefined}
        />
      )}
      <AmountInput
        label={t("codes.least")}
        tag={t("fields.optional")}
        help={t("codes.leastHelp")}
        currency={currency}
        value={least}
        onChange={setLeast}
        tried={tried}
      />
      <div className="grid items-start gap-5 sm:grid-cols-2">
        <TextField
          label={t("codes.first")}
          tag={t("fields.optional")}
          type="date"
          value={first}
          onChange={({ target }) => setFirst(target.value)}
        />
        <TextField
          label={t("codes.last")}
          tag={t("fields.optional")}
          type="date"
          value={last}
          onChange={({ target }) => setLast(target.value)}
          error={tried && isBackwards ? t("codes.backwards") : undefined}
        />
      </div>
      <TextField
        label={t("codes.most")}
        tag={t("fields.optional")}
        help={t("codes.mostHelp")}
        inputMode="numeric"
        autoComplete="off"
        value={most}
        onChange={({ target }) => setMost(target.value)}
        error={tried && limit === undefined ? t("fields.notWhole") : undefined}
      />
      {code && (
        <div>
          <Button variant="quiet" icon={<Trash2 aria-hidden />} onClick={() => setIsDeleting(true)}>
            {t("common.delete")}
          </Button>
        </div>
      )}
    </FormDialog>
  );
}

function DeleteCode({ code: { code }, onClose }: { code: Code; onClose: () => void }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const remove = useShopCall("shop.delete_code", () => {
    toasts.add({ title: t("common.deleted") });
    onClose();
  });
  return (
    <FormDialog
      title={t("common.deleteTitle", { title: code })}
      description={t("codes.deleteHelp")}
      action={t("common.delete")}
      danger
      pending={remove.isPending}
      problem={remove.error ? explain(remove.error) : undefined}
      onClose={onClose}
      onSubmit={() => remove.mutate({ code })}
    />
  );
}
