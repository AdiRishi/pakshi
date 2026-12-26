import { wireMoney } from "@repo/definition/wire";
import {
  askToLeave,
  CheckField,
  FieldRow,
  FormDialog,
  MoneyField,
  SelectField,
  TextField,
  toast,
  useForm,
  type Action,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, useBlocker, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { useCan } from "../../shell/me.ts";
import { useSite, useSiteLanguageName } from "../../shell/site.ts";
import { providersQuery, refreshShopAndMoney } from "../data.ts";
import { DueField, useUsualDue } from "./due.tsx";
import { words } from "./words.ts";

const route = getRouteApi("/studio/payments/");

/**
 * Lets whoever may write payments down write a bill for anything. It is open while the address of the
 * page says so.
 */
export function useAskForMoney() {
  const text = useWords(words);
  const navigate = route.useNavigate();
  const { asks: isOpen = false } = route.useSearch();
  const setIsOpen = (next: boolean) => {
    navigate({
      search: (now) => ({ ...now, asks: next ? true : undefined }),
      replace: !next,
      ignoreBlocker: !next,
    }).catch(reportError);
  };
  const mayAsk = useCan()("payments.record");
  const { data } = useQuery({ ...providersQuery, enabled: mayAsk });
  const currencies = [...new Set(data?.flatMap((one) => one.currencies))];
  const action: Action = {
    label: text.ask,
    icon: <Plus aria-hidden />,
    onAction: () => setIsOpen(true),
  };
  return {
    action: currencies.length ? action : undefined,
    dialog: isOpen && currencies.length > 0 && (
      <Bill currencies={currencies} onClose={() => setIsOpen(false)} />
    ),
  };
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
  due: string | null;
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
      language: null,
      due: useUsualDue(),
      sends: true,
    },
    required: ["title", "amount", "currency", "due"],
    check: ({ amount, email, sends }) => ({
      amount: amount !== null && amount <= 0 ? text.noAmount : undefined,
      email: sends && !email.trim() ? text.emailNeeded : undefined,
    }),
    save: ({ title, amount, currency, name, email, language, due, sends }) =>
      atFields(async () => {
        if (amount === null || currency === null) return;
        const { id } = await api.call("money.ask", {
          title,
          amount: wireMoney(amount, currency),
          buyer: { name: name.trim() || null, email: email.trim() || null },
          language,
          due,
          sends,
          once,
        });
        toast.success(text.askDone);
        await refreshShopAndMoney(client);
        await navigate({ to: "/payments/$id", params: { id }, ignoreBlocker: true });
      }),
  });
  useBlocker({
    disabled: !form.hasChanges,
    shouldBlockFn: async () => form.isSaving || !(await askToLeave()),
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
          none={text.theirLanguage(nameLanguage(languages[0] ?? ""))}
          choices={languages.map((one) => ({ value: one, label: nameLanguage(one) }))}
          {...form.field("language")}
        />
      )}
      <DueField hint={sends ? text.dueRemind : text.dueNoEmail} {...form.field("due")} />
      <CheckField label={text.sends} {...form.field("sends")} />
    </FormDialog>
  );
}
