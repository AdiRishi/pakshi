import { dayOf, dayText, timeText, type Clock } from "@repo/definition/values";
import { useUi } from "@repo/ui";

const upper = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** How many days from now, on the site's clock. Yesterday is -1. */
const daysAway = (time: number, { timeZone }: Clock) =>
  (Date.parse(dayOf(time, timeZone)) - Date.parse(dayOf(Date.now(), timeZone))) / 86_400_000;

/** "Today", "Tomorrow", or the day itself. */
export function nameDay(time: number, clock: Clock) {
  const away = daysAway(time, clock);
  return Math.abs(away) <= 1
    ? upper(new Intl.RelativeTimeFormat(clock.locale, { numeric: "auto" }).format(away, "day"))
    : dayText(dayOf(time, clock.timeZone), clock.locale);
}

/** A moment in full, such as "Tomorrow at 18:00" in words that every language can order itself. */
export const formatMoment = (time: number, clock: Clock) =>
  `${nameDay(time, clock)}, ${timeText(time, clock)}`;

/** Gives a function that says a day with its year, for what people file, such as "28 December 2026". */
export function useFullDay() {
  const { language } = useUi();
  const format = new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone: "UTC" });
  return (day: string) => format.format(new Date(`${day}T00:00:00Z`));
}
