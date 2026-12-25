import { decimalsOf, readDecimal, wireMoney } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ask, type Answer, type Question } from "../api.ts";
import { Choices } from "../components/choices.tsx";
import { Dialog, FormDialog } from "../components/dialog.tsx";
import { TextField } from "../components/field.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import type { Payment } from "./data.ts";
import { SecondStep } from "./second-step.tsx";
import { useBuyerName, useMoney, useNames } from "./words.ts";

interface RefundProps {
  payment: Payment;
  onClose: () => void;
}

/** Gives all or a part of a payment back, and says before that what will happen. */
export const Refund = (props: RefundProps) => (
  <SecondStep onClose={props.onClose}>
    <AskRefund {...props} />
  </SecondStep>
);

type Refunding = Pick<Question<"money.refund">, "amount" | "keep" | "seen">;

function AskRefund({ payment, onClose }: RefundProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const explain = useExplain();
  const money = useMoney();
  const name = useBuyerName()(payment.buyer);
  // It names this refund, so that nothing goes back twice if the first answer gets lost.
  const [once] = useState(() => crypto.randomUUID());
  const prepared = useQuery({
    ...ask("money.prepare_refund", { payment: payment.id }),
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const refund = useMutation({
    mutationFn: (refunding: Refunding) =>
      api.call("money.refund", { payment: payment.id, once, ...refunding }),
    onSuccess: async (_, { amount }) => {
      await client.invalidateQueries();
      const provider = prepared.data?.byHandAt;
      toasts.add({
        title: provider
          ? t("refund.doneByHand", { amount: money(amount), provider })
          : t("refund.done", { amount: money(amount), name }),
      });
      onClose();
    },
    onError: async (error) => {
      // A colleague was faster, so the amounts here are old.
      if (error instanceof StaffRefusal && error.code === "condition") await prepared.refetch();
    },
  });
  const help = t("refund.help", { name, title: payment.title });

  if (!prepared.data)
    return (
      <Dialog open title={t("refund.title")} description={help} onClose={onClose}>
        {prepared.error ? (
          <LoadFailed error={prepared.error} retry={() => prepared.refetch()} />
        ) : (
          <Loading rows={3} />
        )}
      </Dialog>
    );
  return (
    <RefundForm
      key={prepared.data.seen}
      prepared={prepared.data}
      name={name}
      help={help}
      isTest={payment.isTest}
      pending={refund.isPending}
      problem={refund.error ? explain(refund.error) : undefined}
      onClose={onClose}
      onRefund={(refunding) => refund.mutate(refunding)}
    />
  );
}

interface RefundFormProps {
  prepared: Answer<"money.prepare_refund">;
  name: string;
  help: string;
  isTest: boolean;
  pending: boolean;
  problem: string | undefined;
  onClose: () => void;
  onRefund: (refunding: Refunding) => void;
}

function RefundForm({ prepared, name, help, isTest, onRefund, ...dialog }: RefundFormProps) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const { left, cancels, byHandAt, seen } = prepared;
  const { titleOf, labelOf, opened } = useNames(cancels?.records ?? [], cancels?.opens ?? null);
  const [typed, setTyped] = useState<string>();
  const [chosen, setChosen] = useState<"keep" | "end">();
  const [tried, setTried] = useState(false);

  // Whoever writes an amount mostly means a part, and then people keep what they bought.
  const keeps = cancels === null || (chosen ?? (typed === undefined ? "end" : "keep")) === "keep";
  const [most, currency] = (keeps ? left : cancels.most).$money;
  const [usual] = (keeps ? left : cancels.usual).$money;
  const decimals = decimalsOf(currency);
  const minor =
    typed === undefined
      ? usual
      : (readDecimal(typed.replaceAll(/\p{Sc}/gu, ""), decimals)?.units ?? 0);
  const amount = wireMoney(minor, currency);
  const isTooMuch = minor > most;
  const isFine = minor > 0 && !isTooMuch;

  const plain = new Intl.NumberFormat(i18n.language, {
    minimumFractionDigits: decimals,
    useGrouping: false,
  });
  const list = new Intl.ListFormat(i18n.language);
  const ends = cancels && [
    ...cancels.records.map((record) =>
      t("refund.record", { title: titleOf(record), label: labelOf(record.collection) }),
    ),
    ...(cancels.order === null ? [] : [t("refund.order", { title: cancels.order })]),
    ...cancels.memberships.map((title) => t("refund.membership", { title })),
    ...(opened.length ? [t("refund.access", { what: list.format(opened) })] : []),
  ];
  const others = keeps ? [] : cancels.others.map(({ title }) => t("refund.other", { title }));
  const words = { amount: money(amount), name };

  return (
    <FormDialog
      {...dialog}
      title={t("refund.title")}
      description={help}
      action={isFine ? t("refund.confirm", words) : t("refund.action")}
      danger
      onSubmit={() => {
        setTried(true);
        if (isFine) onRefund({ amount, keep: keeps, seen });
      }}
    >
      <TextField
        label={t("refund.amount")}
        tag={t("refund.of", { amount: money(wireMoney(most, currency)) })}
        inputMode="decimal"
        autoComplete="off"
        value={typed ?? plain.format(usual / 10 ** decimals)}
        onFocus={({ target }) => target.select()}
        onChange={({ target }) => setTyped(target.value)}
        error={
          isTooMuch
            ? t("refund.tooMuch", { amount: money(wireMoney(most, currency)) })
            : tried && !isFine
              ? t("fields.notDecimal")
              : undefined
        }
      />
      {ends && (
        <Choices
          label={t("refund.keepOrEnd")}
          value={keeps ? "keep" : "end"}
          onChange={setChosen}
          options={[
            { value: "end", label: t("refund.end"), help: list.format(ends) },
            { value: "keep", label: t("refund.keep"), help: t("refund.keepHelp") },
          ]}
        />
      )}
      <output className="bg-wash block rounded-xl px-4 py-3 text-pretty">
        <span className="sr-only">{t("refund.summary")}: </span>
        {isFine && (
          <>
            {minor < most
              ? t("refund.some", { ...words, rest: money(wireMoney(most - minor, currency)) })
              : others.length
                ? t("refund.allWith", { ...words, others: list.format(others) })
                : t("refund.all", words)}{" "}
            {ends && (keeps ? t("refund.keeps") : t("refund.ends", { what: list.format(ends) }))}{" "}
            {byHandAt && t("refund.byHand", { provider: byHandAt })}{" "}
            {isTest && t("payments.testHelp")}
          </>
        )}
      </output>
    </FormDialog>
  );
}
