import { dayOf, dayText, timeOfDayText } from "@repo/definition/time";
import { addDays, addMonths, firstDayOfWeek } from "@ui-sdk/core/date";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import type { ReactElement } from "react";

import { Button } from "../actions/button.tsx";
import { useUi } from "../app/context.ts";
import { useNow } from "../app/use-now.ts";
import { useWidth } from "../app/use-width.ts";
import { SelectField } from "../form/choice-field.tsx";
import type { Day } from "../form/date-field.tsx";
import type { Tone } from "../page/mark.tsx";
import { Loading } from "../page/states.tsx";
import { Agenda } from "./agenda.tsx";
import { daysAround, momentOf } from "./days.ts";
import { Month } from "./month.tsx";
import { Week } from "./week.tsx";

export interface CalendarEvent {
  readonly id: string;
  readonly title: string;
  /** On the clock of the site, such as "2026-12-28T09:30". */
  readonly start: string;
  readonly end: string;
  /** Such as where it is, or who gives it. */
  readonly detail?: string;
  readonly tone?: Tone;
  /** Can't be moved, such as something that is over. */
  readonly isFixed?: boolean;
}

/** What a calendar shows: the week or the month around a day. */
export interface CalendarView {
  readonly day: Day;
  readonly span: "week" | "month";
}

export interface CalendarProps {
  label: string;
  view: CalendarView;
  onView: (view: CalendarView) => void;
  events: readonly CalendarEvent[];
  /** Nobody knows yet what is on these days, so they aren't shown as if they were free. */
  isLoading?: boolean;
  linkTo: (event: CalendarEvent) => ReactElement;
  /** Stores that an event moved. The calendar shows it there when `events` has it. */
  onMove?: (event: CalendarEvent, to: Pick<CalendarEvent, "start" | "end">) => void | Promise<void>;
  /** Whether somebody can change how long an event lasts here. */
  canStretch?: boolean;
  /** Begins a new event where somebody pressed. */
  onAdd?: (at: Pick<CalendarEvent, "start" | "end">) => void;
  /** The first and the last hour of a day. Earlier and later events make it longer. */
  hours?: readonly [number, number];
  /** The events have days and no times, so it shows whole months, with everything on each day. */
  isByDay?: boolean;
}

const phoneWidth = 640;

/** The days that a calendar shows, also those around a month that fill up its weeks. */
export const calendarDays = ({ day, span }: CalendarView, language: string) =>
  daysAround(day, span, firstDayOfWeek(language));

/** What happens on the days of a week or a month. */
export function Calendar(props: CalendarProps) {
  const { language, timeZone, texts } = useUi();
  const { ref, width } = useWidth();
  const now = useNow();
  const { onView, onAdd, hours = [8, 20], isByDay = false, isLoading = false } = props;
  const view = isByDay ? { ...props.view, span: "month" as const } : props.view;
  const { day, span } = view;
  const days = calendarDays(view, language);
  const today = dayOf(now, timeZone);
  const go = (step: 1 | -1) => () =>
    onView({ ...view, day: span === "week" ? addDays(day, 7 * step) : addMonths(day, step) });
  const write = new Intl.DateTimeFormat(
    language,
    span === "week"
      ? { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }
      : { month: "long", year: "numeric", timeZone: "UTC" },
  );
  const at = (of: Day) => new Date(`${of}T00:00:00Z`);
  const Shown = width < phoneWidth ? Agenda : span === "week" ? Week : Month;

  return (
    <section aria-label={props.label} ref={ref} className="grid gap-3">
      <header className="flex flex-wrap items-center gap-2">
        <h2 aria-live="polite" className="me-auto text-base max-sm:basis-full">
          {span === "week"
            ? write.formatRange(at(days[0] ?? day), at(days.at(-1) ?? day))
            : write.format(at(day))}
        </h2>
        <div className="flex items-center">
          <Button
            variant="quiet"
            isIconOnly
            label={texts.calendar.previous[span]}
            icon={<ChevronLeft aria-hidden className="rtl:-scale-x-100" />}
            onAction={go(-1)}
          />
          <Button label={texts.calendar.today} onAction={() => onView({ ...view, day: today })} />
          <Button
            variant="quiet"
            isIconOnly
            label={texts.calendar.next[span]}
            icon={<ChevronRight aria-hidden className="rtl:-scale-x-100" />}
            onAction={go(1)}
          />
        </div>
        {!isByDay && (
          <div className="w-28">
            <SelectField
              isLabelHidden
              label={texts.calendar.show}
              choices={[
                { value: "week", label: texts.calendar.week },
                { value: "month", label: texts.calendar.month },
              ]}
              value={span}
              onChange={(next) => next && onView({ ...view, span: next })}
            />
          </div>
        )}
        {onAdd && (
          <Button
            label={texts.calendar.add}
            icon={<Plus aria-hidden />}
            onAction={() =>
              onAdd({
                start: momentOf(day, hours[0] * 60),
                end: momentOf(day, hours[0] * 60 + 60),
              })
            }
          />
        )}
      </header>
      {isLoading ? (
        <Loading lines={8} />
      ) : (
        width > 0 && (
          <Shown {...props} view={view} days={days} today={today} now={now} hours={hours} />
        )
      )}
    </section>
  );
}

export interface DaysProps extends CalendarProps {
  days: readonly Day[];
  today: Day;
  now: number;
  hours: readonly [number, number];
}

/** What a screen reader says about an event, such as "Choir, Tue, 29 Dec, 18:30 to 20:00". */
export function useEventText(isByDay = false) {
  const { language, texts, timeZone } = useUi();
  const today = dayOf(useNow(), timeZone);
  return ({ title, start, end, detail }: Omit<CalendarEvent, "id">) => {
    const day = (moment: string) => dayText(moment.slice(0, 10), language, today);
    const time = (moment: string) => timeOfDayText(moment.slice(11, 16), language);
    // An event that ends at midnight belongs to the day before.
    const isOneDay = end <= momentOf(start.slice(0, 10), 24 * 60);
    if (isByDay) return [title, day(start), detail].filter(Boolean).join(", ");
    return [
      title,
      day(start),
      texts.calendar.between(time(start), isOneDay ? time(end) : `${day(end)}, ${time(end)}`),
      detail,
    ]
      .filter(Boolean)
      .join(", ");
  };
}
