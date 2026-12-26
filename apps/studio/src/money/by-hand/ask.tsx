import { wireMoney } from "@repo/definition/wire";
import {
  CheckField,
  FieldRow,
  FormDialog,
  MoneyField,
  SelectField,
  TextField,
  toast,
  useForm,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { HandCoins } from "lucide-react";
import { useState } from "react";

import { api } from "../../api.ts";
import { Button } from "../../components/button.tsx";
import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { useCan } from "../../shell/me.ts";
import { useSite, useSiteLanguageName } from "../../shell/site.ts";
import { providersQuery } from "../data.ts";
import { words } from "./words.ts";

/** Writes a bill for anything, for whoever may write payments down. */
export function AskForMoney() {
  const text = useWords(words);
  const [isOpen, setIsOpen] = useState(false);
  const mayAsk = useCan()("payments.record");
  const { data } = useQuery({ ...providersQuery, enabled: mayAsk });
  const currencies = [...new Set(data?.flatMap((one) => one.currencies))];
  if (!currencies.length) return null;
  return (
    <>
      <Button icon={<HandCoins aria-hidden />} onClick={() => setIsOpen(true)}>
        {text.ask}
      </Button>
      {isOpen && <Bill currencies={currencies} onClose={() => setIsOpen(false)} />}
    </>
  );
}

interface BillProps {
  currencies: readonly string[];
  onClose: () => void;
}

interface Values {
  title: string;
  amount: number | null;
  currency: string | null;
  name: string;
  email: string;
  language: string | null;
  sends: boolean;
}

function Bill({ currencies, onClose }: BillProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const navigate = useNavigate();
  const { languages } = useSite();
  const nameLanguage = useSiteLanguageName();
  // It names this bill, so that a second try after a lost answer finds the same one.
  const [once] = useState(() => crypto.randomUUID());
  const form = useForm<Values>({
    saved: {
      title: "",
      amount: null,
      currency: currencies[0] ?? null,
      name: "",
      email: "",
      language: languages[0] ?? null,
      sends: true,
    },
    required: ["title", "amount", "currency"],
    check: ({ amount, email, sends }) => ({
      amount: amount !== null && amount <= 0 ? text.noAmount : undefined,
      email: sends && !email.trim() ? text.emailNeeded : undefined,
    }),
    save: ({ title, amount, currency, name, email, language, sends }) =>
      atFields(async () => {
        if (amount === null || currency === null) return;
        const { id } = await api.call("money.ask", {
          title,
          amount: wireMoney(amount, currency),
          buyer: { name: name.trim() || null, email: email.trim() || null },
          language,
          sends,
          once,
        });
        await client.invalidateQueries();
        toast.success(text.askDone);
        await navigate({ to: "/payments/$id", params: { id } });
      }),
  });
  const { currency, sends } = form.values;
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.askTitle}
      description={text.askWhy}
      submit={text.askConfirm}
      needsPerson={{ kind: "charge", consequence: sends ? text.sendsWhy : text.makes }}
    >
      <TextField label={text.what} hint={text.whatHint} {...form.field("title")} />
      <FieldRow>
        <MoneyField
          label={text.amount}
          currency={currency ?? currencies[0] ?? ""}
          {...form.field("amount")}
        />
        {currencies.length > 1 && (
          <SelectField
            label={text.currency}
            choices={currencies.map((one) => ({ value: one, label: one }))}
            {...form.field("currency")}
          />
        )}
      </FieldRow>
      <FieldRow>
        <TextField label={text.name} {...form.field("name")} />
        <TextField label={text.email} type="email" {...form.field("email")} />
      </FieldRow>
      {languages.length > 1 && (
        <SelectField
          label={text.language}
          choices={languages.map((one) => ({ value: one, label: nameLanguage(one) }))}
          {...form.field("language")}
        />
      )}
      <CheckField label={text.sends} {...form.field("sends")} />
    </FormDialog>
  );
}
