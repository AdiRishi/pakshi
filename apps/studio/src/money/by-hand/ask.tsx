import { sameNumberIn } from "@repo/definition/numbers";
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
  useFormat,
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
import { useMoney } from "../names.ts";
import { words as paymentWords } from "../payment-words.ts";
import { DueField, useUsualDue } from "./due.tsx";
import { words } from "./words.ts";

const route = getRouteApi("/studio/payments/");

/** The currencies that somebody can ask for. Empty for whoever may not. */
export function useAskable() {
  const mayAsk = useCan()("payments.record");
  const { data = [] } = useQuery({ ...providersQuery, enabled: mayAsk });
  // Another part of the page can have asked, for somebody who may only read.
  return mayAsk ? [...new Set(data.flatMap((one) => one.currencies))] : [];
}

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
  const openBill = useNavigate();
  const currencies = useAskable();
  const action: Action = {
    label: text.ask,
    icon: <Plus aria-hidden />,
    onAction: () => setIsOpen(true),
  };
  return {
    action: currencies.length ? action : undefined,
    dialog: isOpen && currencies.length > 0 && (
      <Bill
        currencies={currencies}
        onClose={() => setIsOpen(false)}
        onAsked={(id) => openBill({ to: "/payments/$id", params: { id }, ignoreBlocker: true })}
      />
    ),
  };
}

interface BillProps {
  currencies: readonly string[];
  /** Whom somebody was looking at when they began. */
  buyer?: { readonly name: string | null; readonly email: string | null };
  onClose: () => void;
  onAsked: (payment: string) => void | Promise<void>;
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

/** Writes a bill. Whoever opens it decides what comes afterwards, so that nobody loses their place. */
export function Bill({ currencies, buyer, onClose, onAsked }: BillProps) {
  const text = useWords(words);
  const { askReview } = useWords(paymentWords);
  const { day } = useFormat();
  const money = useMoney();
  const client = useQueryClient();
  const { languages } = useSite();
  const nameLanguage = useSiteLanguageName();
  // It names this bill, so that a second try after a lost answer finds the same one.
  const [once] = useState(() => crypto.randomUUID());
  const form = useForm<Values>({
    saved: {
      title: "",
      amount: null,
      currency: currencies[0] ?? null,
      name: buyer?.name ?? "",
      email: buyer?.email ?? "",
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
        await onAsked(id);
      }),
  });
  useBlocker({
    disabled: !form.hasChanges,
    shouldBlockFn: async () => form.isSaving || !(await askToLeave()),
  });
  const { title, amount, currency, email, due, sends } = form.values;
  // What goes out, once there is enough to say it.
  const review =
    title.trim() && amount && currency && email.trim() && due
      ? askReview(money(wireMoney(amount, currency)), title.trim(), email.trim(), day(due))
      : text.sendsWhy;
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
      needsPerson={{ kind: "charge", consequence: sends ? review : text.makes }}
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
            onChange={(next) => {
              if (amount !== null && next !== null && currency !== null)
                form.change("amount", sameNumberIn(next, amount, currency));
              form.change("currency", next);
            }}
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
