import { dayOf, dayText, momentText, timeText } from "@repo/definition/time";
import { moneyText } from "@repo/definition/values";

import { useUi } from "./context.ts";
import { useNow } from "./use-now.ts";

/** A day of the calendar, which has 23 or 25 hours when the clocks change. */
function daysAfter(day: string, days: number) {
  const date = new Date(`${day}T00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** How amounts and times read on every page, in the reader's language and on the clock of the site. */
export function useFormat() {
  const { language, timeZone } = useUi();
  const now = useNow();
  const clock = { locale: language, timeZone };

  /** Such as "today, 5:58 am", for the middle of a sentence. */
  function momentInside(at: number) {
    const day = dayOf(at, timeZone);
    const today = dayOf(now, timeZone);
    const near = [0, -1, 1].find((days) => daysAfter(today, days) === day);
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
