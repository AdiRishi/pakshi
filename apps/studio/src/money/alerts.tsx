import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ask } from "../api.ts";
import { Button } from "../components/button.tsx";
import { FormDialog } from "../components/dialog.tsx";
import { Notice } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { alertsQuery, type Alert, type Payment } from "./data.ts";
import { Refund } from "./refund.tsx";
import { SecondStep } from "./second-step.tsx";

/** Everything about money that needs a decision, before the list of payments. */
export function AllAlerts() {
  const { t } = useTranslation();
  const { data = [] } = useQuery(alertsQuery);
  if (!data.length) return null;
  return (
    <section aria-label={t("payments.alerts")} className="mb-8">
      <h2 className="mb-2 text-lg">{t("payments.alerts")}</h2>
      <ul className="border-line divide-line divide-y border-y">
        {data.map((alert) => (
          <li key={alert.about}>
            <OneOfAll alert={alert} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function OneOfAll({ alert }: { alert: Alert }) {
  const { payment, subscription, title, words } = alert;
  const link =
    payment !== null
      ? ({ to: "/payments/$id", params: { id: payment } } as const)
      : subscription !== null
        ? ({ to: "/payments/memberships/$id", params: { id: subscription } } as const)
        : null;
  const text = (
    <span className="min-w-0 flex-1">
      {title && <span className="block font-semibold wrap-anywhere">{title}</span>}
      <span className="block max-w-[75ch] text-pretty wrap-anywhere">{words}</span>
    </span>
  );
  // What isn't about a payment has no page of its own, so it is settled here.
  if (!link)
    return (
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 py-3.5">
        {text}
        <Solve about={alert.about} />
      </div>
    );
  return (
    <Link {...link} className="hover:bg-wash -mx-3 flex items-center gap-5 rounded-lg px-3 py-3.5">
      {text}
      <ChevronRight aria-hidden className="text-control size-5 shrink-0" />
    </Link>
  );
}

/** On the page of the payment or the membership that they are about. */
export const OwnAlerts = ({
  alerts,
  payment,
}: {
  alerts: readonly Alert[];
  /** The one that this page is about. */
  payment?: Payment;
}) =>
  alerts.length > 0 && (
    <div className="mb-6 grid gap-3">
      {alerts.map(({ about, words, refund, wantsDecision }) => (
        <Notice
          key={about}
          tone="attention"
          action={
            refund !== null ? (
              <SettleRefund refund={refund} />
            ) : wantsDecision && payment ? (
              <Decide about={about} payment={payment} />
            ) : (
              <Solve about={about} />
            )
          }
        >
          <span className="wrap-anywhere">{words}</span>
        </Notice>
      ))}
    </div>
  );

/** Money of a sale went to the bank or came back from it, and only a person knows what that means. */
function Decide({ about, payment }: { about: string; payment: Payment }) {
  const { t } = useTranslation();
  const { data } = useQuery(ask("money.prepare_refund", { payment: payment.id }));
  const [way, setWay] = useState<"cancel" | "keep">();
  return (
    <>
      {data?.cancels && <Button onClick={() => setWay("cancel")}>{t("refund.cancelTitle")}</Button>}
      {data && data.left.$money[0] > 0 && (
        <Button onClick={() => setWay("keep")}>{t("refund.giveRest")}</Button>
      )}
      <Solve about={about} label={t("refund.leave")} />
      {way && <Refund payment={payment} begins={way} onClose={() => setWay(undefined)} />}
    </>
  );
}

function Solve({ about, label }: { about: string; label?: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const explain = useExplain();
  const solve = useMutation({
    mutationFn: () => api.call("money.solved", { about }),
    onSuccess: async () => {
      await client.invalidateQueries();
      toasts.add({ title: t("payments.solved") });
    },
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
  });
  return (
    <Button pending={solve.isPending} onClick={() => solve.mutate()}>
      {label ?? t("payments.solve")}
    </Button>
  );
}

const ways = {
  isDone: { call: "money.refund_is_done", saved: "refund.isDoneSaved" },
  again: { call: "money.refund_again", saved: "refund.againSaved" },
} as const;

/** For money that should go back and didn't. */
function SettleRefund({ refund }: { refund: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const explain = useExplain();
  const [way, setWay] = useState<keyof typeof ways>();
  const close = () => setWay(undefined);
  const settle = useMutation({
    mutationFn: ({ call }: (typeof ways)[keyof typeof ways]) => api.call(call, { refund }),
    onSuccess: async (_, { saved }) => {
      await client.invalidateQueries();
      toasts.add({ title: t(saved) });
      close();
    },
  });
  return (
    <>
      <Button onClick={() => setWay("isDone")}>{t("refund.isDone")}</Button>
      <Button variant="quiet" onClick={() => setWay("again")}>
        {t("refund.again")}
      </Button>
      {way && (
        <SecondStep onClose={close}>
          <FormDialog
            title={t(`refund.${way}Title`)}
            description={t(`refund.${way}Help`)}
            action={t(`refund.${way}`)}
            pending={settle.isPending}
            problem={settle.error ? explain(settle.error) : undefined}
            onClose={close}
            onSubmit={() => settle.mutate(ways[way])}
          />
        </SecondStep>
      )}
    </>
  );
}
