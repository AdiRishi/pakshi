import { moneyText } from "@repo/definition/values";
import type { HiddenMoney, WireMoney } from "@repo/definition/wire";
import { useTranslation } from "react-i18next";

import { useTitles } from "../people/data.ts";
import { useClock, useSite } from "../shell/site.ts";

/**
 * Gives a function that writes an amount as this reader does, such as "£12.50". One that they may not
 * see is empty.
 */
export function useMoney() {
  const { locale } = useClock();
  return ({ $money: amount }: WireMoney | HiddenMoney) =>
    amount ? moneyText(amount[0], amount[1], locale) : "";
}

/** Gives a function that says who paid. Somebody who didn't get that far has no name yet. */
export function useBuyerName() {
  const { t } = useTranslation();
  return ({ name, email }: { name: string | null; email: string | null }) =>
    name || email || t("payments.unknown");
}

type Opens = Readonly<Record<string, readonly string[]>>;
interface RecordName {
  readonly collection: string;
  readonly id: string;
}

/** Gives functions that name records, and what access opens, for a sentence. */
export function useNames(records: readonly RecordName[], opens: Opens | null) {
  const { t } = useTranslation();
  const { collections, accounts } = useSite();
  const entries = Object.entries(opens ?? {}).flatMap(([collection, ids]) =>
    ids.filter((id) => id !== "all").map((id) => ({ collection, id })),
  );
  const titles = useTitles([...records, ...entries]);
  const titleOf = ({ collection, id }: RecordName) =>
    titles.find((one) => one.collection === collection && one.id === id)?.title ||
    t("common.untitled");
  const labelOf = (name: string) =>
    collections.find((collection) => collection.name === name)?.label ??
    accounts?.opens.find(({ collection }) => collection === name)?.label ??
    name;
  return {
    titles,
    titleOf,
    labelOf,
    opened: Object.entries(opens ?? {}).flatMap(([collection, ids]) =>
      ids.map((id) =>
        id === "all"
          ? t("payments.everything", { label: labelOf(collection) })
          : titleOf({ collection, id }),
      ),
    ),
  };
}
