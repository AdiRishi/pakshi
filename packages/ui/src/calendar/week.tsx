import { dayOf, timeOfDayText, timeText } from "@repo/definition/values";
import { renderElement, usePart, usePrimitive } from "@ui-sdk/react/primitive";
import clsx from "clsx";
import { useLayoutEffect, useRef, type ReactNode } from "react";

import { runAction } from "../actions/question.tsx";
import { useUi } from "../app/context.ts";
import { inBackground } from "../app/in-background.ts";
import { useEventText, type DaysProps } from "./calendar.tsx";
import { minutesOf, momentOf, partOn } from "./days.ts";
import { week, type WeekSpan } from "./week-spans.ts";

/** The days side by side, with the hours from top to bottom. */
export function Week({ label, days, today, hours, events, linkTo, onMove, onAdd, now }: DaysProps) {
  const { language, timeZone, texts, explain } = useUi();
  const describe = useEventText();
  const parts = events.flatMap((event) =>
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
    return describe(
      event && spans.some((span) => span.id === id && span.isFixed)
        ? event
        : {
            title: event?.title ?? texts.calendar.newEvent,
            detail: event?.detail,
            start: momentOf(track, start),
            end: momentOf(track, end),
          },
    );
  };
  const grid = usePrimitive(week, {
    days,
    spans,
    from: from * 60,
    until: until * 60,
    canAdd: onAdd !== undefined,
    labelOf,
    message: texts.calendar.moved,
    onChange: ({ action, id, track, start, end }) => {
      const at = { start: momentOf(track, start), end: momentOf(track, end) };
      const event = byId.get(id);
      if (action === "add") onAdd?.(at);
      else if (event && onMove)
        inBackground(runAction({ onAction: () => onMove(event, at) }, explain));
      return action === "move";
    },
  });
  const nowMinutes = minutesOf(
    `${dayOf(now, timeZone)}T${timeText(now, { locale: "sv-SE", timeZone })}`,
  );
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
          <div />
          {days.map((day) => (
            <h3 key={day} aria-current={day === today ? "date" : undefined}>
              {weekday.format(new Date(day))}
            </h3>
          ))}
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
                      isFixed={span.isFixed}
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
                        {event && !event.start.startsWith(day)
                          ? texts.calendar.goesOn
                          : timeOfDayText(momentOf(day, span.start).slice(11), language)}
                        {event?.detail !== undefined && `, ${event.detail}`}
                      </span>
                      {!span.isFixed && <span data-span-edge="end" />}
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
  isFixed: boolean;
  children: ReactNode;
}

const EventPart = ({ value, label, isFixed, children }: EventPartProps) =>
  usePart(
    week,
    "event",
    { value },
    {
      "aria-label": label,
      className: clsx("ui-event", !isFixed && "cursor-grab touch-none"),
      children,
    },
    "li",
  );
