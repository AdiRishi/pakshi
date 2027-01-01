import { math } from "@repo/definition/numbers/site";
import type { WireMoney } from "@repo/definition/wire";

import type { Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useMoney } from "./names.ts";
import { words } from "./words.ts";

/** Gives a function that says what goes back, and what stays. */
export function useRefundWords() {
  const text = useWords(words);
  const money = useMoney();
  return (amount: WireMoney, most: WireMoney, name: string) => {
    const rest = math.fromWire(most).minus(math.fromWire(amount));
    return rest.units > 0
      ? text.some(money(amount), name, money(rest.wire))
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
