import type { SettleInput, StaffPayment, UnansweredItem } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, can, describeError } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { Alert } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useLocale } from "../i18n/index.ts";
import { formatMoney } from "../money.ts";
import { useSession } from "../session.ts";
import { Notice } from "./delivery-problem.tsx";

type Outcome = SettleInput["outcome"];

const outcomes = {
  payment: ["unpaid"],
  refund: ["returned", "kept"],
  dispute: ["returned", "kept"],
} as const satisfies Record<UnansweredItem["kind"], readonly Outcome[]>;

function settlement(checkoutId: string, item: UnansweredItem, outcome: Outcome): SettleInput {
  if (item.kind === "payment" || outcome === "unpaid") return { checkoutId, outcome: "unpaid" };
  return { checkoutId, reference: item.reference, outcome };
}

/** What the provider no longer answers about, for staff to settle from the provider's dashboard. */
export function Unanswered({ payment }: { payment: StaffPayment }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const canSettle = can(useSession(), "payments.refund");
  const { checkoutId, currency, unanswered } = payment;
  const [choice, setChoice] = useState<{ item: UnansweredItem; outcome: Outcome }>();
  const amountOf = (item: UnansweredItem) =>
    formatMoney(item.kind === "payment" ? payment.amount : item.amount, currency, locale);
  return (
    <>
      {unanswered.map((item) => (
        <Notice
          key={item.kind === "payment" ? item.kind : item.reference}
          title={t(`payments.unanswered.${item.kind}`, { amount: amountOf(item) })}
          help={t(
            canSettle ? `payments.unanswered.${item.kind}Help` : "payments.unanswered.noAccess",
          )}
        >
          {canSettle && (
            <div className="flex flex-wrap gap-2">
              {outcomes[item.kind].map((outcome) => (
                <Button key={outcome} onClick={() => setChoice({ item, outcome })}>
                  {t(`payments.unanswered.${outcome}.action`)}
                </Button>
              ))}
            </div>
          )}
        </Notice>
      ))}
      {choice && (
        <SettleDialog
          input={settlement(checkoutId, choice.item, choice.outcome)}
          amount={amountOf(choice.item)}
          onClose={() => setChoice(undefined)}
        />
      )}
    </>
  );
}

interface SettleDialogProps {
  input: SettleInput;
  amount: string;
  onClose: () => void;
}

function SettleDialog({ input, amount, onClose }: SettleDialogProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const settle = useMutation({
    mutationFn: () => api.payments("settle", input),
    onSuccess: ({ status }) => {
      toasts.add({ title: t(`payments.unanswered.done.${status}`) });
      onClose();
    },
    onSettled: () =>
      Promise.all(
        ["orders", "payments", "commerce"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      ),
  });
  return (
    <Dialog
      open
      modal="alert"
      title={t(`payments.unanswered.${input.outcome}.title`, { amount })}
      description={t(`payments.unanswered.${input.outcome}.help`)}
      onClose={onClose}
    >
      <p className="mt-3 text-pretty">{t("payments.unanswered.record")}</p>
      {settle.error && (
        <div className="mt-4">
          <Alert>{describeError(t, settle.error)}</Alert>
        </div>
      )}
      <DialogActions>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" pending={settle.isPending} onClick={() => settle.mutate()}>
          {t(`payments.unanswered.${input.outcome}.confirm`)}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
