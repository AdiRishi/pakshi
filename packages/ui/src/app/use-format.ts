import { dayOf, dayText, momentText, moneyText, timeText } from "@repo/definition/values";

import { useUi } from "./context.ts";
import { useNow } from "./use-now.ts";

const dayInMilliseconds = 86_400_000;

/** How amounts and times read on every page, in the reader's language and on the clock of the site. */
export function useFormat() {
  const { language, timeZone } = useUi();
  const now = useNow();
  const clock = { locale: language, timeZone };

  /** Such as "today, 5:58 am", for the middle of a sentence. */
  function momentInside(at: number) {
    const day = dayOf(at, timeZone);
    const near = [0, -1, 1].find((days) => dayOf(now + days * dayInMilliseconds, timeZone) === day);
    if (near === undefined) return momentText(at, clock);
    const name = new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(near, "day");
    return `${name}, ${timeText(at, clock)}`;
  }

  return {
    momentInside,
    /** Such as "Tomorrow, 9:00 am", "Yesterday, 4:40 pm" and "Wed, 23 Dec, 12:52 pm". */
    moment: (at: number) => {
      const text = momentInside(at);
      return `${text.charAt(0).toLocaleUpperCase(language)}${text.slice(1)}`;
    },
    /** For a day such as "2026-12-29". */
    day: (day: string) => dayText(day, language),
    /** For an amount in the smallest unit of its currency. */
    money: (amount: number, currency: string) => moneyText(amount, currency, language),
    number: (value: number) => value.toLocaleString(language),
  };
}
