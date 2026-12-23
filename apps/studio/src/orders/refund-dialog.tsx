import type { RefundInput, StaffOrder as Order } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { once } from "../attempts.ts";
import { FormDialog } from "../components/form-dialog.tsx";
import { toasts } from "../components/toasts.tsx";
import { UnitField } from "../components/unit-field.tsx";
import { useLocale } from "../i18n/index.ts";
import { formatMoney, moneyInput, parseMoney } from "../money.ts";
import { expectedRefundQuery, useRefreshOrder } from "./data.ts";
import { beforeHandover } from "./workflow.ts";

interface RefundDialogProps {
  order: Order;
  /** What was paid, less every refund confirmed or on its way. */
  refundable: number;
  onClose: () => void;
}

export function RefundDialog({ order, refundable, onClose }: RefundDialogProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const client = useQueryClient();
  const refresh = useRefreshOrder(order.orderId);
  const { orderId, checkoutId, currency, status, amount: paid, terms } = order;
  const [value, setValue] = useState(moneyInput(refundable, currency));
  const [checked, setChecked] = useState(false);
  const money = (minor: number) => formatMoney(minor, currency, locale);
  const amount = parseMoney(value, currency);
  const refund = useMutation({
    mutationFn: (input: Omit<RefundInput, "idempotencyKey">) =>
      once("refund", input, (request, idempotencyKey) =>
        api.payments.refund({ ...request, idempotencyKey }),
      ),
    onSuccess: async (result, input) => {
      if (result.status === "succeeded" || result.status === "pending") {
        const expected = paid - refundable + input.amount;
        client.setQueryData(expectedRefundQuery(orderId).queryKey, expected);
        toasts.add({
          title: t(`orders.refund.${result.status}`, { amount: money(input.amount) }),
        });
        onClose();
      }
      await refresh();
    },
  });

  function amountProblem() {
    if (!amount) return t("orders.refund.required");
    if (amount > refundable) return t("orders.refund.tooMuch", { amount: money(refundable) });
    return undefined;
  }
  const problem = amountProblem();

  function outcome() {
    if (refund.error) return `${describeError(t, refund.error)} ${t("orders.refund.uncertain")}`;
    const result = refund.data?.status;
    if (!result || result === "pending" || result === "succeeded") return undefined;
    return t(`orders.refund.problem.${result}`);
  }

  return (
    <FormDialog
      title={t("orders.refund.title")}
      description={t("orders.refund.help", { amount: money(refundable) })}
      action={
        amount && !problem
          ? t("orders.refund.action", { amount: money(amount) })
          : t("orders.action.refund")
      }
      pending={refund.isPending}
      problem={outcome()}
      onClose={onClose}
      onSubmit={() => {
        setChecked(true);
        if (amount && !problem) refund.mutate({ checkoutId, amount });
      }}
    >
      <UnitField
        label={t("orders.refund.amount")}
        unit={currency}
        value={value}
        onChange={({ target }) => setValue(target.value)}
        error={checked ? problem : undefined}
      />
      {beforeHandover(status) && amount === refundable && (
        <p className="bg-beak-wash rounded-lg px-3.5 py-2.5 text-pretty">
          {t("orders.refund.cancels")}
        </p>
      )}
      {terms.giftCard > 0 && (
        <p className="text-muted text-pretty">
          {t("orders.refund.giftCard", { amount: money(terms.giftCard) })}
        </p>
      )}
    </FormDialog>
  );
}
