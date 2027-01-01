import { readerOf } from "@repo/definition/texts";
import { isDay, parseInstant } from "@repo/definition/time";
import { type ComponentProps, useSyncExternalStore } from "react";

import { usePlace } from "./use-place.ts";

export interface TimeProps extends Omit<ComponentProps<"time">, "dateTime" | "children"> {
  /** A moment, a day such as "2027-02-14", or a time of day such as "18:30". */
  value: Date | string;
  /** What to write of a moment. The default is "both". */
  show?: "date" | "time" | "both";
  /** Another form, as `Intl.DateTimeFormat` takes it, such as `{ weekday: "long", day: "numeric", month: "long" }`. */
  options?: Omit<Intl.DateTimeFormatOptions, "timeZone">;
  /**
   * Whose clock it is. The default is that of the business. With "visitor", for a lesson online, the
   * page begins with the clock of the business and changes once it is awake. So say which one it is,
   * with `timeZoneName: "short"` in `options`.
   */
  zone?: "business" | "visitor";
}

const styles = {
  date: { dateStyle: "long" },
  time: { timeStyle: "short" },
  both: { dateStyle: "long", timeStyle: "short" },
} as const;

/** A day and a time of day are the same everywhere, so they are read and written in one time zone. */
function momentOf(value: Date | string) {
  if (value instanceof Date) return { moment: value, only: undefined };
  if (isDay(value)) return { moment: new Date(`${value}T00:00Z`), only: "date" } as const;
  const time = parseInstant(`1970-01-01T${value}Z`);
  if (time !== undefined) return { moment: new Date(time), only: "time" } as const;
  const instant = parseInstant(value);
  if (instant === undefined)
    throw new RangeError(`Expected a day, time or instant with an offset, got "${value}".`);
  return { moment: new Date(instant), only: undefined };
}

const never = () => () => {};

/**
 * Shows a moment, a day or a time of day in the language of the page and in the time zone of the
 * business, the same on the server and in the browser.
 *
 * ```tsx
 * <Time value={lesson.starts} />
 * <Time value={lesson.starts} show="time" />
 * <Time value={booking.day} options={{ weekday: "short", day: "numeric", month: "short" }} />
 * ```
 */
export function Time({ value, show = "both", options, zone = "business", ...others }: TimeProps) {
  const { language, timeZone } = usePlace();
  const theirs = useSyncExternalStore(
    never,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => timeZone,
  );
  const { moment, only } = momentOf(value);
  const written = new Intl.DateTimeFormat(readerOf(language, {}).locale, {
    ...(options ?? styles[only ?? show]),
    timeZone: only ? "UTC" : zone === "visitor" ? theirs : timeZone,
  }).format(moment);
  return (
    // Two browsers can write the same date with another space or comma, and the server is a third one.
    <time
      {...others}
      dateTime={only ? String(value) : moment.toISOString()}
      suppressHydrationWarning
    >
      {written}
    </time>
  );
}
