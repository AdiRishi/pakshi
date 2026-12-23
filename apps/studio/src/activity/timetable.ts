const dayNames = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

function dayNumber(text: string) {
  const named = dayNames.indexOf(text.toUpperCase());
  if (named !== -1) return named;
  return /^[0-7]$/.test(text) ? Number(text) : undefined;
}

/** Reads the days of a week from a list such as `MON-FRI` or `1,4`. Sunday is 0. */
function weekdays(field: string): readonly number[] | undefined {
  if (field === "*") return dayNames.map((_, day) => day);
  const days = new Set<number>();
  for (const part of field.split(",")) {
    const [from, to = from, ...rest] = part.split("-").map(dayNumber);
    if (from === undefined || to === undefined || rest.length || to < from) return undefined;
    for (let day = from; day <= to; day++) days.add(day % 7);
  }
  return [...days].toSorted((a, b) => a - b);
}

function clock(minute: string, hour: string) {
  if (!/^\d+$/.test(minute) || !/^\d+$/.test(hour)) return undefined;
  return { hour: Number(hour), minute: Number(minute) };
}

export type Timetable =
  | {
      readonly kind: "weekly";
      readonly days: readonly number[];
      readonly at: ReturnType<typeof clock>;
    }
  | {
      readonly kind: "monthly";
      readonly date: number;
      readonly at: NonNullable<ReturnType<typeof clock>>;
    }
  | { readonly kind: "custom" };

/** Reads the common patterns of a cron expression. Anything else is a custom timetable. */
export function readTimetable(cron: string): Timetable {
  const [minute = "", hour = "", date = "", month, week = ""] = cron.trim().split(/\s+/);
  if (month !== "*") return { kind: "custom" };
  const at = clock(minute, hour);
  if (date === "*") {
    const days = weekdays(week);
    return days ? { kind: "weekly", days, at } : { kind: "custom" };
  }
  if (week !== "*" || !at || !/^\d+$/.test(date)) return { kind: "custom" };
  return { kind: "monthly", date: Number(date), at };
}

export function formatClock({ hour, minute }: { hour: number; minute: number }, locale: string) {
  return new Date(Date.UTC(2026, 0, 1, hour, minute)).toLocaleTimeString(locale, {
    timeStyle: "short",
    timeZone: "UTC",
  });
}

/** 4 January 2026 is a Sunday. */
export function weekdayName(day: number, locale: string, weekday: "long" | "narrow") {
  return new Date(Date.UTC(2026, 0, 4 + day)).toLocaleDateString(locale, {
    weekday,
    timeZone: "UTC",
  });
}

/** Whether two places read the same time on their clocks at one moment. */
export function sameClock(time: number, timeZone: string) {
  const read = (zone?: string) =>
    new Date(time).toLocaleString("en", { dateStyle: "short", timeStyle: "short", timeZone: zone });
  return read(timeZone) === read();
}
