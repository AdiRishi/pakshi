import { wireMoney, type WireMoney } from "@repo/definition/wire";
import { useTranslation } from "react-i18next";

import type { Answer } from "../api.ts";
import { AmountInput, type Amount } from "./amount-input.tsx";
import { useMoney } from "./words.ts";

/** What somebody wrote instead of the usual amount. */
export type TypedAmount = { readonly amount: Amount } | undefined;

interface Refund {
  typed: TypedAmount;
  usual: WireMoney;
  /** What is left to give back. */
  most: WireMoney;
  /** Whether it can be none, because something is cancelled too. */
  orNothing?: boolean;
}

/** What goes back, or undefined if it is more than is left, no amount, or none and it can't be. */
export function amountBack({ typed, usual, most, orNothing = false }: Refund) {
  const amount = typed ? typed.amount : usual;
  if (!amount || amount.$money[0] > most.$money[0]) return undefined;
  return amount.$money[0] > 0 || orNothing ? amount : undefined;
}

interface RefundAmountProps extends Refund {
  help?: string;
  tried: boolean;
  onType: (typed: TypedAmount) => void;
}

/** How much goes back. */
export function RefundAmount({ help, tried, onType, ...refund }: RefundAmountProps) {
  const { t } = useTranslation();
  const money = useMoney();
  const { typed, usual, most } = refund;
  const value = typed ? typed.amount : usual;
  const isTooMuch = value && value.$money[0] > most.$money[0];
  return (
    <AmountInput
      label={t("refund.amount")}
      tag={t("refund.of", { amount: money(most) })}
      help={help}
      currency={most.$money[1]}
      value={value}
      onChange={(amount) => onType({ amount })}
      tried={tried}
      error={
        isTooMuch
          ? t("refund.tooMuch", { amount: money(most) })
          : tried && !amountBack(refund)
            ? t("fields.aboveZero")
            : undefined
      }
    />
  );
}

/** Gives a function that says what goes back, and what stays. */
export function useRefundWords() {
  const { t } = useTranslation();
  const money = useMoney();
  return (amount: WireMoney, most: WireMoney, name: string) => {
    const [left, currency] = most.$money;
    const rest = left - amount.$money[0];
    return rest > 0
      ? t("refund.some", { amount: money(amount), name, rest: money(wireMoney(rest, currency)) })
      : t("refund.all", { amount: money(amount), name });
  };
}

/** Gives a function that says who has to give the money back, or null if Pakshi does it. */
export function useWhoGivesBack() {
  const { t } = useTranslation();
  return ({
    byHandAt,
    wasByHand,
  }: Pick<Answer<"money.prepare_refund">, "byHandAt" | "wasByHand">) => {
    if (wasByHand) return t("refund.yourself");
    return byHandAt === null ? null : t("refund.byHand", { provider: byHandAt });
  };
}
