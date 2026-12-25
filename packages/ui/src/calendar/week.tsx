import { dayOf, timeOfDayText, timeText } from "@repo/definition";
import type { Span } from "@ui-sdk/core";
import { renderElement, usePart, usePrimitive } from "@ui-sdk/react/primitive";
import clsx from "clsx";
import type { ReactNode } from "react";

import { runAction } from "../actions/question.tsx";
import { useUi } from "../app/context.ts";
import { inBackground } from "../app/in-background.ts";
import { useEventText, type DaysProps } from "./calendar.tsx";
import { minutesOf, momentOf } from "./days.ts";
import { week } from "./week-spans.ts";

/** The days side by side, with the hours from top to bottom. */
export function Week({ label, days, today, hours, events, linkTo, onMove, onAdd, now }: DaysProps) {
  const { language, timeZone, texts, explain } = useUi();
  const describe = useEventText();
  const here = events.filter(({ start }) => days.includes(start.slice(0, 10)));
  const byId = new Map(here.map((event) => [event.id, event]));
  const spans = here.map((event) => {
    const track = event.start.slice(0, 10);
    const start = minutesOf(event.start);
    // What goes on after midnight ends at the bottom of its first day.
    const end = event.end.startsWith(track) ? minutesOf(event.end) : 24 * 60;
    return {
      id: event.id,
      track,
      start,
      end: Math.max(end, start + 15),
      isFixed: !onMove || event.isFixed === true,
      tone: event.tone,
    };
  });
  const from = Math.min(hours[0], ...spans.map(({ start }) => Math.floor(start / 60)));
  const until = Math.max(hours[1], ...spans.map(({ end }) => Math.ceil(end / 60)));
  const labelOf = ({ id, track, start, end }: Span) =>
    describe({
      title: byId.get(id)?.title ?? texts.calendar.newEvent,
      detail: byId.get(id)?.detail,
      start: momentOf(track, start),
      end: momentOf(track, end),
    });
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
                        {timeOfDayText(momentOf(day, span.start).slice(11), language)}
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
