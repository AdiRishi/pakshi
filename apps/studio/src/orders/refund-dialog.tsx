import type { RefundInput } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { toasts } from "../components/toasts.tsx";
import { UnitField } from "../components/unit-field.tsx";
import { useLocale } from "../i18n/index.ts";
import { formatMoney, moneyInput, parseMoney } from "../money.ts";
import { saleTotals, suggestedRefund, type Sale } from "./refunds.ts";
import { beforeHandover } from "./workflow.ts";

interface RefundDialogProps {
  sale: Sale;
  onClose: () => void;
}

export function RefundDialog({ sale, onClose }: RefundDialogProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const client = useQueryClient();
  const { checkoutId, currency, balance } = sale;
  const { refundable, giftCard, giftReturned } = saleTotals(sale);
  const [reviewedKey] = useState(balance?.nextKey);
  const suggested = suggestedRefund(sale);
  const [value, setValue] = useState(() =>
    suggested === undefined ? "" : moneyInput(suggested, currency),
  );
  const [checked, setChecked] = useState(false);
  const money = (minor: number) => formatMoney(minor, currency, locale);
  const zeroDue = sale.amount === 0;
  const amount = zeroDue ? 0 : parseMoney(value, currency);
  const full = amount === refundable;
  const order = "terms" in sale;
  const returnedValue = order ? sale.returnedValue : 0;
  const hasAccess = order
    ? sale.terms.lines.some((line) => line.kind === "access")
    : sale.hasAccess;
  const refund = useMutation({
    mutationFn: (input: RefundInput) => api.payments("refund", input),
    onSuccess: (result, input) => {
      if (result.status === "succeeded" || result.status === "pending") {
        toasts.add({
          title: zeroDue
            ? t("orders.refund.reversed")
            : t(`orders.refund.${result.status}`, { amount: money(input.amount) }),
        });
        onClose();
      }
    },
    onSettled: () =>
      Promise.all(
        ["orders", "payments", "commerce"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      ),
  });

  const declined = refund.data?.status === "failed";
  const unconfirmed = !balance || balance.unconfirmed;
  if (declined || !reviewedKey || balance?.nextKey !== reviewedKey) {
    return (
      <Dialog
        open
        title={t(
          !declined
            ? "orders.refund.changed"
            : unconfirmed
              ? "orders.refund.check"
              : "orders.refund.failed",
        )}
        description={t(
          !declined
            ? "orders.refund.review"
            : unconfirmed
              ? "orders.refund.unconfirmed"
              : "orders.refund.problem.failed",
        )}
        onClose={onClose}
      >
        <DialogActions>
          <Button onClick={onClose}>{t("common.close")}</Button>
        </DialogActions>
      </Dialog>
    );
  }

  function amountProblem() {
    if (amount === undefined || (!zeroDue && !amount)) return t("orders.refund.required");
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
      title={t(zeroDue ? "orders.refund.reverse" : "orders.refund.title")}
      description={
        zeroDue
          ? t("orders.refund.noCharge")
          : t("orders.refund.help", { amount: money(refundable) })
      }
      action={
        zeroDue
          ? t("orders.refund.reverseAction")
          : amount && !problem
            ? t("orders.refund.action", { amount: money(amount) })
            : t("orders.action.refund")
      }
      pending={refund.isPending}
      problem={outcome()}
      onClose={onClose}
      onSubmit={() => {
        setChecked(true);
        if (amount !== undefined && !problem)
          refund.mutate({ checkoutId, amount, idempotencyKey: reviewedKey });
      }}
    >
      {!zeroDue && (
        <UnitField
          label={t("orders.refund.amount")}
          unit={currency}
          value={value}
          onChange={({ target }) => setValue(target.value)}
          error={checked ? problem : undefined}
        />
      )}
      {unconfirmed && (
        <p className="bg-beak-wash rounded-lg px-3.5 py-2.5 text-pretty">
          {t("orders.refund.unconfirmed")}
        </p>
      )}
      {returnedValue > 0 && (
        <p className="text-muted text-pretty">
          {t("orders.refund.returned", { amount: money(returnedValue) })}
        </p>
      )}
      {suggested === undefined && !zeroDue && (
        <p className="bg-beak-wash rounded-lg px-3.5 py-2.5 text-pretty">
          {t("orders.refund.reversesAll", { amount: money(refundable) })}
        </p>
      )}
      {giftCard > giftReturned && (
        <p className="text-muted text-pretty">
          {t(full ? "orders.refund.giftCard" : "orders.refund.giftUnchanged", {
            amount: money(giftCard),
          })}
        </p>
      )}
      {full && (order ? beforeHandover(sale.status) : sale.hasGoods) && (
        <p className="bg-beak-wash rounded-lg px-3.5 py-2.5 text-pretty">
          {t(
            !order
              ? "orders.refund.mayCancel"
              : sale.terms.stockedBy === null
                ? "orders.refund.cancels"
                : "orders.refund.cancelsStocked",
          )}
        </p>
      )}
      {full && hasAccess && <p className="text-pretty">{t("orders.refund.access")}</p>}
    </FormDialog>
  );
}
