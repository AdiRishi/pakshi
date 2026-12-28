import { useMoney } from "../money/names.ts";
import type { Listed } from "./data.ts";

/** Gives a function that writes an amount of a document. What a credit note takes back is below zero. */
export function useSigned() {
  const money = useMoney();
  return ({ kind }: Pick<Listed, "kind">, { $money }: Listed["gross"]) =>
    $money && money({ $money: [kind === "credit_note" ? -$money[0] : $money[0], $money[1]] });
}
