import { dayOf } from "@repo/definition/values";
import { Trash2 } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/button.tsx";
import { Choices } from "../../components/choices.tsx";
import { FormDialog } from "../../components/dialog.tsx";
import { TextField } from "../../components/field.tsx";
import { toasts } from "../../components/toasts.tsx";
import { useExplain } from "../../errors.ts";
import { words as fieldWords } from "../../fields/words.ts";
import { addDays, fromLocalInput } from "../../format/clock.ts";
import { useWords } from "../../i18n/words.ts";
import { AmountInput, type Amount } from "../../money/amount-input.tsx";
import { useClock } from "../../shell/site.ts";
import type { Code } from "../data.ts";
import { useShopCall } from "../use-shop-call.ts";
import { words } from "./words.ts";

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
  const labels = useWords(words);
  const fieldText = useWords(fieldWords);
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
  const [first, setFirst] = useState(code?.from ? dayOf(code.from, clock.timeZone) : "");
  // It ends at the midnight after its last day.
  const [last, setLast] = useState(code?.until ? dayOf(code.until - 1, clock.timeZone) : "");
  const [most, setMost] = useState(code?.most ? String(code.most) : "");
  const [tried, setTried] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const save = useShopCall("shop.save_code", () => {
    toasts.add({ title: labels.saved });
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
      title={code ? labels.change(code.code) : labels.add}
      description={labels.help}
      action={labels.save}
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
          label={labels.code}
          help={labels.codeHelp}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={name}
          onChange={({ target }) => setName(target.value.toUpperCase())}
          error={tried && !name.trim() ? labels.required : undefined}
        />
      )}
      <Choices
        label={labels.takes}
        value={kind}
        onChange={setKind}
        options={[
          { value: "percent", label: labels.percent },
          { value: "amount", label: labels.amount },
        ]}
      />
      {kind === "percent" ? (
        <TextField
          label={labels.howManyPercent}
          tag="%"
          inputMode="numeric"
          autoComplete="off"
          value={percent}
          onChange={({ target }) => setPercent(target.value)}
          error={tried && !share ? labels.percentWrong : undefined}
        />
      ) : (
        <AmountInput
          label={labels.howMuch}
          currency={currency}
          value={amount}
          onChange={setAmount}
          tried={tried}
          error={tried && !takes ? labels.aboveZero : undefined}
        />
      )}
      <AmountInput
        label={labels.least}
        tag={labels.optional}
        help={labels.leastHelp}
        currency={currency}
        value={least}
        onChange={setLeast}
        tried={tried}
      />
      <div className="grid items-start gap-5 sm:grid-cols-2">
        <TextField
          label={labels.first}
          tag={labels.optional}
          type="date"
          value={first}
          onChange={({ target }) => setFirst(target.value)}
        />
        <TextField
          label={labels.last}
          tag={labels.optional}
          type="date"
          value={last}
          onChange={({ target }) => setLast(target.value)}
          error={tried && isBackwards ? labels.backwards : undefined}
        />
      </div>
      <TextField
        label={labels.most}
        tag={labels.optional}
        help={labels.mostHelp}
        inputMode="numeric"
        autoComplete="off"
        value={most}
        onChange={({ target }) => setMost(target.value)}
        error={tried && limit === undefined ? fieldText.notWhole : undefined}
      />
      {code && (
        <div>
          <Button variant="quiet" icon={<Trash2 aria-hidden />} onClick={() => setIsDeleting(true)}>
            {labels.delete}
          </Button>
        </div>
      )}
    </FormDialog>
  );
}

function DeleteCode({ code: { code }, onClose }: { code: Code; onClose: () => void }) {
  const labels = useWords(words);
  const explain = useExplain();
  const remove = useShopCall("shop.delete_code", () => {
    toasts.add({ title: labels.deleted });
    onClose();
  });
  return (
    <FormDialog
      title={labels.deleteTitle(code)}
      description={labels.deleteHelp}
      action={labels.delete}
      danger
      pending={remove.isPending}
      problem={remove.error ? explain(remove.error) : undefined}
      onClose={onClose}
      onSubmit={() => remove.mutate({ code })}
    />
  );
}
