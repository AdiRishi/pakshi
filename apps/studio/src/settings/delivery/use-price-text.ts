import type { HiddenMoney, WireMoney } from "@repo/definition/wire";
import { useFormat } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import type { Delivery } from "./data.ts";
import { words } from "./words.ts";

/** Gives a function that writes what a delivery costs in a few words, such as "from £3.95". */
export function usePriceText() {
  const text = useWords(words);
  const { money } = useFormat();
  return (price: Delivery["price"]) => {
    const all: readonly (WireMoney | HiddenMoney)[] =
      price.by === "order" ? [price.price] : price.steps.map((step) => step.price);
    const amounts = all.flatMap(({ $money }) => ($money ? [$money] : []));
    const [lowest, ...higher] = amounts.toSorted(([one], [other]) => one - other);
    // Somebody without the permission to see amounts.
    if (!lowest) return "";
    const cheapest = lowest[0] ? money(...lowest) : text.free;
    return higher.length ? text.from(cheapest) : cheapest;
  };
}
