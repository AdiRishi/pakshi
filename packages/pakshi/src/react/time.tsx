import { readerOf } from "@repo/definition/texts";
import { useRouterState } from "@tanstack/react-router";
import { type ComponentProps, useSyncExternalStore } from "react";

import { placeOfPage } from "#form-page";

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
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value))
    return { moment: new Date(`${value}T00:00Z`), only: "date" } as const;
  if (/^\d{2}:\d{2}/u.test(value))
    return { moment: new Date(`1970-01-01T${value}Z`), only: "time" } as const;
  return { moment: new Date(value), only: undefined };
}

/**
 * The address of the page that is there. While somebody goes to another one, that is still this one,
 * and `location` names the next.
 */
const useShownPage = () =>
  useRouterState({
    select({ matches }) {
      const { pathname = "/", search } = matches.at(-1) ?? {};
      const words = Object.entries({ ...search }).flatMap(([name, word]) =>
        typeof word === "string" ? [[name, word]] : [],
      );
      return `${pathname}?${new URLSearchParams(words).toString()}`;
    },
  });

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
  const { language, timeZone } = placeOfPage(useShownPage());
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
