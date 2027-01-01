import { isDay } from "./calendar.ts";
import { dayOf } from "./zones.ts";

/** How somebody reads a moment: in their language, on the clock of the site. */
export interface Clock {
  readonly locale: string;
  readonly today?: string;
  readonly timeZone: string;
}

/** A British school writes its dates the British way, also for a reader whose own English is American. */
export const localeFor = (reader: string, siteLanguages: readonly string[]) => {
  const [language] = reader.split("-");
  return siteLanguages.find((tag) => tag.startsWith(`${language}-`)) ?? reader;
};

/** Durable labels include the year. A live display can supply the site's current day. */
export function dayText(day: string, locale: string, today?: string) {
  if (!isDay(day)) return day;
  const isThisYear = day.slice(0, 4) === today?.slice(0, 4);
  return Temporal.PlainDate.from(day).toLocaleString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(!isThisYear && { year: "numeric" }),
  });
}

export const timeText = (time: number, { locale, timeZone }: Clock) =>
  new Date(time).toLocaleTimeString(locale, { timeStyle: "short", timeZone });

/** A time of day such as "18:30", which no time zone changes. */
export const timeOfDayText = (time: string, locale: string) =>
  time ? Temporal.PlainTime.from(time).toLocaleString(locale, { timeStyle: "short" }) : "";

/** Such as "Tue, 29 Dec, 5:00 pm". It never says "tomorrow", so it stays right. */
export const momentText = (time: number, clock: Clock) =>
  `${dayText(dayOf(time, clock.timeZone), clock.locale, clock.today)}, ${timeText(time, clock)}`;
