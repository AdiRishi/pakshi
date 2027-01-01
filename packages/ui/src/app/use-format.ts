import { moneyText } from "@repo/definition/numbers";
import { daysBetween, dayOf, dayText, momentText, timeText } from "@repo/definition/time";

import { useUi } from "./context.ts";
import { useNow } from "./use-now.ts";

/** How amounts and times read on every page, in the reader's language and on the clock of the site. */
export function useFormat() {
  const { language, timeZone } = useUi();
  const now = useNow();
  const today = dayOf(now, timeZone);
  const clock = { locale: language, timeZone, today };

  /** Such as "today, 5:58 am", for the middle of a sentence. */
  function momentInside(at: number) {
    const day = dayOf(at, timeZone);
    const near = daysBetween(today, day);
    if (Math.abs(near) > 1) return momentText(at, clock);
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
    day: (day: string) => dayText(day, language, today),
    /** For an amount in the smallest unit of its currency. */
    money: (amount: number, currency: string) => moneyText(amount, currency, language),
    number: (value: number) => value.toLocaleString(language),
  };
}
