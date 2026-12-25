import { dayOf, type Clock } from "@repo/definition/values";

import { fromLocalInput } from "../format/clock.ts";

/** Enough to look back at the whole year before this one. */
const monthsBack = 24;

/** The months or the quarters until now on the site's clock, the latest first. */
export function periodsOf(months: number, clock: Clock) {
  const [year = 0, month = 1] = dayOf(Date.now(), clock.timeZone).split("-").map(Number);
  const names = new Intl.DateTimeFormat(clock.locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const latest = Math.floor((month - 1) / months) * months;
  return Array.from({ length: monthsBack / months + 1 }, (_, back) => {
    const start = latest - back * months;
    const firstDay = (at: number) => new Date(Date.UTC(year, at, 1));
    const midnight = (day: Date) =>
      fromLocalInput(`${day.toISOString().slice(0, 10)}T00:00`, clock) ?? day.getTime();
    return {
      from: midnight(firstDay(start)),
      until: midnight(firstDay(start + months)),
      name: names.formatRange(firstDay(start), firstDay(start + months - 1)),
    };
  });
}
