import type { WireMoney } from "@repo/definition/wire";
import { useFormat } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { words } from "./words.ts";

/** Sets what the buyer pays against what the courier asks the shop for, in one currency. */
export function usePostageText() {
  const { postage } = useWords(words);
  const { money } = useFormat();
  return (courier: string, buyer: WireMoney, quoted: WireMoney) => {
    const [amount, currency] = quoted.$money;
    const left = buyer.$money[0] - amount;
    const difference = money(Math.abs(left), currency);
    const asks = postage.asks(courier, money(amount, currency));
    if (left === 0) return `${asks} ${postage.same}`;
    return `${asks} ${left > 0 ? postage.left(difference) : postage.short(difference)}`;
  };
}
