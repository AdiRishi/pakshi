import { wireMoney, type WireMoney } from "@repo/definition/wire";

import type { Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { AmountInput, type Amount } from "./amount-input.tsx";
import { useMoney } from "./names.ts";
import { words } from "./words.ts";

/** What somebody wrote instead of the usual amount. */
export type TypedAmount = { readonly amount: Amount } | undefined;

interface Refund {
  typed: TypedAmount;
  usual: WireMoney;
  /** What is left to give back. */
  most: WireMoney;
}

/** What goes back, or undefined if it is more than is left, or no amount. */
export function amountBack({ typed, usual, most }: Refund) {
  const amount = typed ? typed.amount : usual;
  if (!amount || amount.$money[0] > most.$money[0]) return undefined;
  return amount.$money[0] > 0 ? amount : undefined;
}

interface RefundAmountProps extends Refund {
  help?: string;
  tried: boolean;
  onType: (typed: TypedAmount) => void;
}

/** How much goes back, for things that come back to the shop. */
export function RefundAmount({ help, tried, onType, ...refund }: RefundAmountProps) {
  const text = useWords(words);
  const money = useMoney();
  const { typed, usual, most } = refund;
  const value = typed ? typed.amount : usual;
  const isTooMuch = value && value.$money[0] > most.$money[0];
  return (
    <AmountInput
      label={text.howMuch}
      tag={text.atMost(money(most))}
      help={help}
      currency={most.$money[1]}
      value={value}
      onChange={(amount) => onType({ amount })}
      tried={tried}
      error={
        isTooMuch
          ? text.tooMuch(money(most))
          : tried && !amountBack(refund)
            ? text.aboveZero
            : undefined
      }
    />
  );
}

/** Gives a function that says what goes back, and what stays. */
export function useRefundWords() {
  const text = useWords(words);
  const money = useMoney();
  return (amount: WireMoney, most: WireMoney, name: string) => {
    const [left, currency] = most.$money;
    const rest = left - amount.$money[0];
    return rest > 0
      ? text.some(money(amount), name, money(wireMoney(rest, currency)))
      : text.goesTo(money(amount), name);
  };
}

/** Gives a function that says who has to give the money back, or `null` if Pakshi does it. */
export function useWhoGivesBack() {
  const text = useWords(words);
  return ({
    byHandAt,
    wasByHand,
  }: Pick<Answer<"money.prepare_refund">, "byHandAt" | "wasByHand">) => {
    if (wasByHand) return text.yourself;
    return byHandAt === null ? null : text.byHand(byHandAt);
  };
}
