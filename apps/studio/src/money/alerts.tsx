import {
  Button,
  Notice,
  Section,
  TextLink,
  toast,
  type Action,
  FormDialog,
  useForm,
  useFormat,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { api, ask } from "../api.ts";
import { Anchor } from "../components/anchor.tsx";
import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import {
  alertsQuery,
  refreshShopAndMoney,
  unresolvedQuery,
  type Alert,
  type Payment,
} from "./data.ts";
import { useBuyerName } from "./names.ts";
import { words as ofPayment } from "./payment-words.ts";
import { Refund } from "./refund.tsx";
import { SecondStep } from "./second-step.tsx";
import { words } from "./words.ts";

/** So many leave the list of payments in sight. */
const mostAtFirst = 5;

/** Everything about money that needs a decision, before the list of payments. */
export function AllAlerts() {
  const text = useWords(words);
  const solve = useSolve();
  const { showAll, unsure } = useWords(ofPayment);
  const nameOf = useBuyerName();
  const { number } = useFormat();
  const { data: alerts = [] } = useQuery(alertsQuery);
  const { data: unresolved } = useQuery(unresolvedQuery);
  // Those that wait for a bank have no alert until it has been silent for hours.
  const silent = (unresolved?.items ?? []).filter(
    ({ id, isUnsure }) => isUnsure && !alerts.some(({ payment }) => payment === id),
  );
  const data = [
    ...silent.map(({ id, title, buyer }) => ({
      about: id,
      payment: id,
      subscription: null,
      payout: null,
      invoice: null,
      title: `${title}, ${nameOf(buyer)}`,
      words: unsure,
      canSolve: false,
    })),
    ...alerts,
  ];
  const [isWhole, setIsWhole] = useState(false);
  if (!data.length) return null;
  const shown = isWhole ? data : data.slice(0, mostAtFirst);
  return (
    <Section
      title={text.alerts}
      action={
        shown.length < data.length
          ? { label: showAll(number(data.length)), onAction: () => setIsWhole(true) }
          : undefined
      }
    >
      <ul aria-label={text.alerts} className="border-border divide-border divide-y border-y">
        {shown.map((alert) => {
          const { payment, subscription, payout, title, words: says } = alert;
          const link =
            payment !== null ? (
              <Link to="/payments/$id" params={{ id: payment }} />
            ) : subscription !== null ? (
              <Link to="/payments/memberships/$id" params={{ id: subscription }} />
            ) : payout !== null ? (
              <Link to="/payments/payouts/$id" params={{ id: payout }} />
            ) : undefined;
          return (
            <li key={alert.about} className="flex flex-wrap items-center gap-x-5 gap-y-2 py-2.5">
              <div className="min-w-0 flex-1 basis-64 text-pretty wrap-anywhere">
                {link && <TextLink link={link}>{title || says}</TextLink>}
                {!link && title && <p className="font-semibold">{title}</p>}
                {(title || !link) && (
                  <p>
                    {says} <InvoiceLink invoice={alert.invoice} />
                  </p>
                )}
              </div>
              {/* What isn't about a payment has no page of its own, so it is settled here. */}
              {!link && solve(alert).map((action) => <Button key={action.label} {...action} />)}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function InvoiceLink({ invoice }: Pick<Alert, "invoice">) {
  if (!invoice) return null;
  return (
    <TextLink link={<Anchor href={invoice.url} target="_blank" />}>{invoice.reference}</TextLink>
  );
}

interface OwnAlertsProps {
  alerts: readonly Alert[];
  /** The one that this page is about. */
  payment?: Payment;
}

/** On the page of the payment or the membership that they are about. */
export const OwnAlerts = ({ alerts, payment }: OwnAlertsProps) =>
  alerts.map((alert) => <OwnAlert key={alert.about} alert={alert} payment={payment} />);

type Settling = keyof (typeof words)["en"]["settle"];
type Open =
  | { readonly kind: "settle"; readonly way: Settling }
  | { readonly kind: "refund"; readonly begins: "cancel" | "keep" };

interface OwnAlertProps {
  alert: Alert;
  payment: Payment | undefined;
}

function OwnAlert({ alert, payment }: OwnAlertProps) {
  const {
    about,
    words: says,
    refund,
    canTryAgain,
    isUncounted,
    wantsDecision,
    asksWhichRefund,
    heldRefund,
    refundMatch,
  } = alert;
  const text = useWords(words);
  const solve = useSolve();
  const canRefund = useCan()("payments.refund");
  const [open, setOpen] = useState<Open>();
  const close = () => setOpen(undefined);
  // Money of a sale went to the bank or came back from it, and only a person knows what that means.
  const decides = refund === null && !asksWhichRefund && wantsDecision && payment !== undefined;
  const { data: prepared } = useQuery({
    ...ask("money.prepare_refund", { payment: payment?.id ?? "", left: payment?.left ?? null }),
    enabled: decides && canRefund,
  });

  const settle = (way: Settling, label = text.settle[way].action): Action => ({
    label,
    onAction: () => setOpen({ kind: "settle", way }),
  });
  const actions = (): readonly Action[] => {
    if (refund !== null)
      return canRefund ? [settle("isDone"), ...(canTryAgain ? [settle("again")] : [])] : [];
    if (refundMatch) return canRefund ? [settle("same"), settle("separate")] : [];
    if (asksWhichRefund) {
      if (!canRefund) return [];
      return heldRefund
        ? [settle("verifyEarlier", text.earlier), ...solve(alert, text.newer)]
        : [
            settle(canTryAgain ? "wasMarked" : "verifyMarked", text.wasMarked),
            ...solve(alert, text.wasOther),
          ];
    }
    if (isUncounted) return canRefund ? [settle("giveBack")] : [];
    if (!decides) return solve(alert);
    const begin = (begins: "cancel" | "keep") => () => setOpen({ kind: "refund", begins });
    return [
      ...(prepared?.cancels ? [{ label: text.cancel, onAction: begin("cancel") }] : []),
      ...(prepared && prepared.left.$money[0] > 0
        ? [{ label: text.refundRest, onAction: begin("keep") }]
        : []),
      ...solve(alert, text.leave),
    ];
  };
  return (
    <>
      <Notice tone="waiting" actions={actions()}>
        <span className="wrap-anywhere">
          {says} <InvoiceLink invoice={alert.invoice} />
        </span>
      </Notice>
      {open?.kind === "refund" && payment && (
        <Refund payment={payment} begins={open.begins} onClose={close} />
      )}
      {open?.kind === "settle" && (
        <SecondStep onClose={close}>
          <Settle
            way={open.way}
            about={about}
            payment={alert.payment ?? ""}
            refund={refund ?? ""}
            onClose={close}
          />
        </SecondStep>
      )}
    </>
  );
}

/** Gives a function that makes the button which takes something off the list, if that is possible. */
function useSolve() {
  const text = useWords(words);
  const client = useQueryClient();
  const mayRecord = useCan()("payments.record");
  return (
    { about, canSolve }: Pick<Alert, "about" | "canSolve">,
    label = text.solve,
  ): readonly Action[] =>
    mayRecord && canSolve
      ? [
          {
            label,
            onAction: async () => {
              await api.call("money.solved", { about });
              toast.success(text.solved);
              await refreshShopAndMoney(client);
            },
          },
        ]
      : [];
}

interface SettleProps {
  way: Settling;
  about: string;
  payment: string;
  refund: string;
  onClose: () => void;
}

/**
 * For money that should go back and didn't, that arrived and couldn't be written down, or of which nobody knows which of two refunds it was: two
 * have the amount that the provider gave back, and one was marked as given back.
 */
function Settle({ way, about, payment, refund, onClose }: SettleProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const { title, why, action, saved } = text.settle[way];
  const form = useForm({
    saved: {},
    save: async () => {
      if (way === "same" || way === "separate")
        await api.call("money.refund_was_marked", { about, match: way });
      else if (way === "wasMarked" || way === "verifyMarked" || way === "verifyEarlier")
        await api.call("money.refund_was_marked", { about });
      else if (way === "giveBack") await api.call("money.give_back", { payment });
      else
        await api.call(way === "isDone" ? "money.refund_is_done" : "money.refund_again", {
          refund,
        });
      toast.success(saved);
      onClose();
      await refreshShopAndMoney(client);
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={title}
      submit={action}
      needsPerson={{ kind: way === "isDone" ? "stop" : "refund", consequence: why }}
    >
      {null}
    </FormDialog>
  );
}
