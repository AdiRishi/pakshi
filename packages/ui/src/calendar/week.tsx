import { clockTimeOf, momentOf as instantOf, timeOfDayText } from "@repo/definition/time";
import { renderElement, usePart, usePrimitive } from "@ui-sdk/react/primitive";
import clsx from "clsx";
import { useLayoutEffect, useRef, type ReactNode } from "react";

import { runAction } from "../actions/question.tsx";
import { PlainLink } from "../actions/text-link.tsx";
import { useUi } from "../app/context.ts";
import { inBackground } from "../app/in-background.ts";
import { useEventText, type DaysProps } from "./calendar.tsx";
import { isLong, later, minutesBetween, minutesOf, momentOf, partOn } from "./days.ts";
import { week, type WeekSpan } from "./week-spans.ts";

/** The days side by side, with the hours from top to bottom. */
export function Week({ label, days, today, hours, events, linkTo, now, ...props }: DaysProps) {
  const { onMove, onAdd, canStretch = true } = props;
  const { language, timeZone, texts, explain } = useUi();
  const describe = useEventText();
  // Whole days would fill a column from top to bottom, so they stand above the hours.
  const long = events.filter((event) => isLong(event) && days.some((day) => partOn(event, day)));
  const parts = events
    .filter((event) => !isLong(event))
    .flatMap((event) =>
      days.flatMap((day) => {
        const part = partOn(event, day);
        return part ? [{ event, day, ...part }] : [];
      }),
    );
  // Long enough for everything that begins or ends here. What only goes on through a day is cut.
  const edges = parts.flatMap(({ start, end, startsBefore, endsAfter }) => [
    ...(startsBefore ? [] : [start, start + 15]),
    ...(endsAfter ? [] : [end - 15, end]),
  ]);
  const from = Math.min(hours[0], ...edges.map((edge) => Math.floor(edge / 60)));
  const until = Math.max(hours[1], ...edges.map((edge) => Math.ceil(edge / 60)));
  const spans = parts.map(({ event, day, start, end, startsBefore, endsAfter }) => {
    const top = Math.max(start, from * 60);
    return {
      id: startsBefore ? `${event.id} ${day}` : event.id,
      track: day,
      start: top,
      end: Math.max(Math.min(end, until * 60), top + 15),
      // Its other days are in other columns, so its own page is the place to move it.
      isFixed: !onMove || event.isFixed === true || startsBefore || endsAfter,
      tone: event.tone,
    };
  });
  const byId = new Map(spans.map(({ id }, at) => [id, parts[at]?.event]));
  const labelOf = ({ id, track, start, end }: WeekSpan) => {
    const event = byId.get(id);
    const before = spans.find((span) => span.id === id);
    const isThere = before?.track === track && before.start === start && before.end === end;
    return describe(
      event && isThere
        ? event
        : {
            title: event?.title ?? texts.calendar.newEvent,
            detail: event?.detail,
            start: momentOf(track, start),
            end: momentOf(track, end),
          },
    );
  };
  /** Where a span brings its event. What is short is drawn longer than it is, so its own end counts. */
  const timesOf = ({ id, track, start, end }: WeekSpan) => {
    const event = byId.get(id);
    const before = spans.find((span) => span.id === id);
    if (!event || !before) return undefined;
    const from = momentOf(track, start);
    const isStretched = end - start !== before.end - before.start;
    return {
      start: from,
      end: isStretched ? momentOf(track, end) : later(event.end, minutesBetween(event.start, from)),
    };
  };
  const grid = usePrimitive(week, {
    days,
    spans,
    from: from * 60,
    until: until * 60,
    canStretch,
    labelOf,
    message: texts.calendar.moved,
    onAdd:
      onAdd &&
      (({ track, start, end }) =>
        onAdd({ start: momentOf(track, start), end: momentOf(track, end) })),
    isOnClock: (span) => {
      const to = timesOf(span);
      // Without ends of their own, events only show one that nobody stores.
      const stored = to && (canStretch ? [to.start, to.end] : [to.start]);
      return stored?.every((time) => instantOf(time, timeZone) !== undefined) ?? false;
    },
    onMove: (span) => {
      const { id } = span;
      const event = byId.get(id);
      const to = timesOf(span);
      if (!event || !to || !onMove) return;
      const move = runAction({ onAction: () => onMove(event, to) }, explain);
      inBackground(move.then(() => grid.api.putDown(id)));
    },
  });
  const nowMinutes = minutesOf(clockTimeOf(now, timeZone));
  // An event that ends at night makes the day longer, and the day still begins where it does.
  const root = useRef<HTMLDivElement>(null);
  const before = (hours[0] - from) / (until - from);
  useLayoutEffect(() => {
    const day = root.current?.querySelector("[data-slot=week-day]");
    if (root.current && day) root.current.scrollTop = before * day.clientHeight;
  }, [before]);
  const weekday = new Intl.DateTimeFormat(language, {
    weekday: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return usePart(
    grid,
    "root",
    {},
    {
      ref: root,
      "aria-label": label,
      className: "ui-week",
      children: ({ spans: shown }) => (
        <>
          <div className="ui-week-head">
            <div />
            {days.map((day) => (
              <h3 key={day} aria-current={day === today ? "date" : undefined}>
                {weekday.format(new Date(day))}
              </h3>
            ))}
            {long.length > 0 && (
              <ul className="ui-week-long" aria-label={texts.calendar.overDays}>
                {long.map((event) => {
                  const its = days.flatMap((day, at) => (partOn(event, day) ? [at + 1] : []));
                  return (
                    <li
                      key={event.id}
                      data-tone={event.tone}
                      className="ui-event truncate"
                      style={{ gridColumn: `${its[0]} / ${(its.at(-1) ?? 0) + 1}` }}
                    >
                      <PlainLink
                        link={linkTo(event)}
                        aria-label={describe(event)}
                        className="font-medium hover:underline"
                      >
                        {event.title}
                      </PlainLink>
                      {event.detail !== undefined && (
                        <span className="text-muted-foreground">, {event.detail}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div aria-hidden className="ui-week-hours">
            {Array.from({ length: until - from }, (_, at) => (
              <span key={at}>
                {at > 0 && timeOfDayText(`${String(from + at).padStart(2, "0")}:00`, language)}
              </span>
            ))}
          </div>
          {days.map((day) => {
            const onDay = shown.filter(({ track }) => track === day);
            return (
              <DayColumn key={day} value={day} label={weekday.format(new Date(day))}>
                {day === today && nowMinutes >= from * 60 && nowMinutes < until * 60 && (
                  <li
                    aria-hidden
                    className="ui-week-now"
                    style={{ top: `${((nowMinutes / 60 - from) / (until - from)) * 100}%` }}
                  />
                )}
                {onDay.map((span) => {
                  const event = byId.get(span.id);
                  return (
                    <EventPart
                      key={span.id}
                      value={span.id}
                      label={labelOf(span)}
                      hint={span.isFixed ? undefined : texts.calendar.hint}
                    >
                      {event
                        ? renderElement(
                            "a",
                            {
                              tabIndex: -1,
                              draggable: false,
                              className: "font-medium no-underline hover:underline",
                              children: event.title,
                            },
                            linkTo(event),
                          )
                        : texts.calendar.newEvent}
                      <span className="text-muted-foreground block truncate">
                        {event && span.id !== event.id
                          ? texts.calendar.goesOn
                          : timeOfDayText(momentOf(day, span.start).slice(11), language)}
                        {event?.detail !== undefined && `, ${event.detail}`}
                      </span>
                      {!span.isFixed && canStretch && <span data-span-edge="end" />}
                    </EventPart>
                  );
                })}
              </DayColumn>
            );
          })}
        </>
      ),
    },
    "div",
  );
}

const DayColumn = (props: { value: string; label: string; children: ReactNode }) =>
  usePart(
    week,
    "day",
    { value: props.value },
    { "aria-label": props.label, className: "ui-week-day", children: props.children },
    "ul",
  );

interface EventPartProps {
  value: string;
  label: string | undefined;
  /** What a screen reader says that it is, if somebody can move it. */
  hint: string | undefined;
  children: ReactNode;
}

const EventPart = ({ value, label, hint, children }: EventPartProps) =>
  usePart(
    week,
    "event",
    { value },
    {
      "aria-label": label,
      "aria-roledescription": hint,
      className: clsx("ui-event touch-manipulation", hint !== undefined && "cursor-grab"),
      children,
    },
    "li",
  );
