import { moneyText } from "@repo/definition/numbers";
import type { HiddenMoney, WireMoney } from "@repo/definition/wire";

import { useWords } from "../i18n/words.ts";
import { everything, useTitles } from "../people/data.ts";
import { useClock, useSite } from "../shell/site.ts";
import { words } from "./words.ts";

/** Writes a day without its weekday, on the clock of the site. */
export function useDays() {
  const { locale, timeZone } = useClock();
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone });
}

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
  const { unknown } = useWords(words);
  return ({ name, email }: { name: string | null; email: string | null }) =>
    name || email || unknown;
}

type Opens = Readonly<Record<string, readonly string[]>>;
interface RecordName {
  readonly collection: string;
  readonly id: string;
}

/** Gives functions that name records, and what access opens, for a sentence. */
export function useNames(records: readonly RecordName[], opens: Opens | null) {
  const text = useWords(words);
  const { collections, accounts } = useSite();
  const entries = Object.entries(opens ?? {}).flatMap(([collection, ids]) =>
    ids.filter((id) => id !== everything).map((id) => ({ collection, id })),
  );
  const titles = useTitles([...records, ...entries]);
  const titleOf = ({ collection, id }: RecordName) =>
    titles.find((one) => one.collection === collection && one.id === id)?.title || text.untitled;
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
        id === everything ? text.everythingIn(labelOf(collection)) : titleOf({ collection, id }),
      ),
    ),
  };
}
