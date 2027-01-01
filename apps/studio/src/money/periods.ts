import { firstOfMonth, startOfDay, type Clock } from "@repo/definition/time";

/** Enough to look back at the whole year before this one. */
const monthsBack = 24;

/** The months or the quarters until now on the site's clock, the latest first. */
export function periodsOf(months: number, clock: Required<Clock>) {
  const { today, timeZone } = clock;
  const month = Temporal.PlainDate.from(today).month;
  const names = new Intl.DateTimeFormat(clock.locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const latest = firstOfMonth(today, -((month - 1) % months));
  return Array.from({ length: monthsBack / months + 1 }, (_, back) => {
    const start = firstOfMonth(latest, -back * months);
    return {
      from: startOfDay(start, timeZone),
      until: startOfDay(firstOfMonth(start, months), timeZone),
      name: names.formatRange(
        startOfDay(start, "UTC"),
        startOfDay(firstOfMonth(start, months - 1), "UTC"),
      ),
    };
  });
}
