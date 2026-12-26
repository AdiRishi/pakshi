import { wireMoney } from "@repo/definition/wire";
import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ask, type Answer, type Question } from "../api.ts";
import { Choices } from "../components/choices.tsx";
import { Dialog, FormDialog } from "../components/dialog.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import type { Payment } from "./data.ts";
import {
  amountBack,
  RefundAmount,
  useRefundWords,
  useWhoGivesBack,
  type TypedAmount,
} from "./refund-amount.tsx";
import { SecondStep } from "./second-step.tsx";
import { useBuyerName, useMoney, useNames } from "./words.ts";

interface RefundProps {
  payment: Pick<Payment, "id" | "title" | "buyer" | "isTest">;
  /** Begins with cancelling what they bought and no money, or with money alone. */
  begins?: "cancel" | "keep";
  onClose: () => void;
}

/** Gives all or a part of a payment back, and says before that what will happen. */
export const Refund = (props: RefundProps) => (
  <SecondStep onClose={props.onClose}>
    <AskRefund {...props} />
  </SecondStep>
);

type Refunding = Pick<Question<"money.refund">, "amount" | "keep" | "seen">;

function AskRefund({ payment, begins, onClose }: RefundProps) {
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
      const back = { amount: money(amount), name };
      const done = provider
        ? t("refund.doneByHand", { ...back, provider })
        : t(prepared.data?.wasByHand ? "refund.doneYourself" : "refund.done", back);
      toasts.add({ title: amount.$money[0] > 0 ? done : t("refund.cancelled") });
      onClose();
    },
    onError: async (error) => {
      // A colleague was faster, so the amounts here are old.
      if (error instanceof StaffRefusal && error.code === "condition") await prepared.refetch();
    },
  });
  const help = t("refund.help", { name, title: payment.title });
  const title = t(begins === "cancel" ? "refund.cancelTitle" : "refund.title");

  if (!prepared.data)
    return (
      <Dialog open title={title} description={help} onClose={onClose}>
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
      begins={begins}
      title={title}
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
  begins: RefundProps["begins"];
  title: string;
  name: string;
  help: string;
  isTest: boolean;
  pending: boolean;
  problem: string | undefined;
  onClose: () => void;
  onRefund: (refunding: Refunding) => void;
}

function RefundForm({
  prepared,
  begins,
  name,
  help,
  isTest,
  onRefund,
  ...dialog
}: RefundFormProps) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const sayRefund = useRefundWords();
  const whoGivesBack = useWhoGivesBack();
  const { left, cancels, seen } = prepared;
  const { titleOf, labelOf, opened } = useNames(cancels?.records ?? [], cancels?.opens ?? null);
  const [typed, setTyped] = useState<TypedAmount>(
    begins === "cancel" ? { amount: wireMoney(0, left.$money[1]) } : undefined,
  );
  const [chosen, setChosen] = useState(begins === "cancel" ? "end" : begins);
  const [tried, setTried] = useState(false);

  // Whoever writes an amount mostly means a part, and then people keep what they bought.
  const keeps = cancels === null || (chosen ?? (typed === undefined ? "end" : "keep")) === "keep";
  const most = keeps ? left : cancels.most;
  const refund = { typed, usual: keeps ? left : cancels.usual, most, orNothing: !keeps };
  const amount = amountBack(refund);
  const isNothing = amount?.$money[0] === 0;
  // The bank took all of it already, so there is only something to cancel.
  const hasMoney = left.$money[0] > 0 || (cancels !== null && cancels.most.$money[0] > 0);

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

  return (
    <FormDialog
      {...dialog}
      description={help}
      action={
        isNothing
          ? t("refund.cancelTitle")
          : amount
            ? t("refund.confirm", { amount: money(amount), name })
            : t("refund.action")
      }
      danger
      onSubmit={() => {
        setTried(true);
        if (amount) onRefund({ amount, keep: keeps, seen });
      }}
    >
      {hasMoney && <RefundAmount {...refund} tried={tried} onType={setTyped} />}
      {ends && hasMoney && (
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
        {amount && (
          <>
            {isNothing
              ? t("refund.nothing")
              : others.length && amount.$money[0] === most.$money[0]
                ? t("refund.allWith", { amount: money(amount), name, others: list.format(others) })
                : sayRefund(amount, most, name)}{" "}
            {ends && (keeps ? t("refund.keeps") : t("refund.ends", { what: list.format(ends) }))}{" "}
            {!isNothing && whoGivesBack(prepared)} {isTest && t("payments.testHelp")}
          </>
        )}
      </output>
    </FormDialog>
  );
}
