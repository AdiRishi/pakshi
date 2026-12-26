/** Fixed durations in milliseconds, independent of the site's clock. */
export const minute = 60_000;
export const hour = 60 * minute;
export const day = 24 * hour;

/** How somebody reads a moment: in their language, on the clock of the site. */
export interface Clock {
  readonly locale: string;
  readonly timeZone: string;
}

/** A British school writes its dates the British way, also for a reader whose own English is American. */
export const localeFor = (reader: string, siteLanguages: readonly string[]) => {
  const [language] = reader.split("-");
  return siteLanguages.find((tag) => tag.startsWith(`${language}-`)) ?? reader;
};

/** The day that a calendar there shows, such as "2026-12-29". */
export const dayOf = (time: number, timeZone: string) =>
  // Swedish writes a date the ISO way.
  new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone }).format(time);

/** A calendar day, which is the same everywhere, such as "Tue, 29 Dec". Another year is in it too. */
export function dayText(day: string, locale: string) {
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return day;
  const isThisYear = day.slice(0, 4) === String(new Date().getUTCFullYear());
  return date.toLocaleDateString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(!isThisYear && { year: "numeric" }),
    timeZone: "UTC",
  });
}

export const timeText = (time: number, { locale, timeZone }: Clock) =>
  new Date(time).toLocaleTimeString(locale, { timeStyle: "short", timeZone });

/** A time of day such as "18:30", which no time zone changes. */
export const timeOfDayText = (time: string, locale: string) =>
  timeText(Date.parse(`1970-01-01T${time}Z`), { locale, timeZone: "UTC" });

/** Such as "Tue, 29 Dec, 5:00 pm". It never says "tomorrow", so it stays right. */
export const momentText = (time: number, clock: Clock) =>
  `${dayText(dayOf(time, clock.timeZone), clock.locale)}, ${timeText(time, clock)}`;
