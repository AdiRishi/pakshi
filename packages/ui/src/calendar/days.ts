import { addDays, monthGrid, startOfWeek } from "@ui-sdk/core/date";

import type { Day } from "../form/date-field.tsx";

/** The week or the month as weeks that this day is in, for a week that starts on `firstDay`. */
export function daysAround(day: Day, span: "week" | "month", firstDay: number) {
  if (span === "month") {
    return monthGrid(day, { weekStartsOn: firstDay, fixedWeeks: false }).flat();
  }
  const first = startOfWeek(day, firstDay);
  return Array.from({ length: 7 }, (_, at) => addDays(first, at));
}

const minutesInDay = 24 * 60;

/** The minutes since midnight of "2026-12-28T09:30". */
export const minutesOf = (moment: string) =>
  Number(moment.slice(11, 13)) * 60 + Number(moment.slice(14, 16));

/** The moment so many minutes after a day begins. The end of a day is the next one's midnight. */
export function momentOf(day: Day, minutes: number): string {
  if (minutes >= minutesInDay) return momentOf(addDays(day, 1), minutes - minutesInDay);
  const [hour, minute] = [Math.floor(minutes / 60), minutes % 60];
  return `${day}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

interface Lasting {
  readonly start: string;
  readonly end: string;
}

/** What a day has of an event, in minutes since its midnight. Nothing if the event is elsewhere. */
export function partOn({ start, end }: Lasting, day: Day) {
  const midnight = `${day}T00:00`;
  const next = `${addDays(day, 1)}T00:00`;
  const startsBefore = start < midnight;
  if (start >= next || (startsBefore && end <= midnight)) return undefined;
  const endsAfter = end > next;
  return {
    start: startsBefore ? 0 : minutesOf(start),
    end: end >= next ? minutesInDay : minutesOf(end),
    startsBefore,
    endsAfter,
  };
}

/** What happens on a day, the earliest first, also what began before it. */
export const eventsOn = <Event extends Lasting>(events: readonly Event[], day: Day) =>
  events
    .filter((event) => partOn(event, day))
    .toSorted((one, other) => one.start.localeCompare(other.start));
