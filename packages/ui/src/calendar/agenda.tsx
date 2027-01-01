import { dayText, timeOfDayText } from "@repo/definition/time";
import { isSameMonth } from "@ui-sdk/core/date";
import clsx from "clsx";

import { PlainLink } from "../actions/text-link.tsx";
import { useUi } from "../app/context.ts";
import { Mark } from "../page/mark.tsx";
import { Empty } from "../page/states.tsx";
import type { DaysProps } from "./calendar.tsx";
import { eventsOn } from "./days.ts";

/** The events below each other, for a phone. */
export function Agenda({ days, today, events, linkTo, view, isByDay = false }: DaysProps) {
  const { language, texts } = useUi();
  // A month also has days of the ones around it, which fill up its weeks.
  const shown = view.span === "month" ? days.filter((day) => isSameMonth(day, view.day)) : days;
  const filled = shown.flatMap((day) => {
    const here = eventsOn(events, day);
    return here.length || day === today ? [{ day, here }] : [];
  });
  if (!filled.length) return <Empty title={texts.calendar.nothing} />;
  return (
    <ol className="border-border m-0 list-none border-t p-0">
      {filled.map(({ day, here }) => (
        <li key={day} className="border-border grid gap-2 border-b py-3">
          <h3 className="text-muted-foreground text-xs">
            {day === today
              ? `${texts.calendar.today}, ${dayText(day, language, today)}`
              : dayText(day, language, today)}
          </h3>
          {here.length === 0 && <p>{texts.calendar.nothing}</p>}
          <ul className="m-0 grid list-none gap-2 p-0">
            {here.map((event) => (
              <li
                key={event.id}
                className={clsx("relative grid", !isByDay && "grid-cols-[4.5rem_minmax(0,1fr)]")}
              >
                {!isByDay && (
                  <span className="tabular-nums">
                    {event.start.startsWith(day)
                      ? timeOfDayText(event.start.slice(11, 16), language)
                      : texts.calendar.goesOn}
                  </span>
                )}
                <span>
                  <PlainLink
                    link={linkTo(event)}
                    className="font-medium after:absolute after:inset-0"
                  >
                    {event.title}
                  </PlainLink>
                  {event.detail !== undefined && (
                    <span className="text-muted-foreground block">
                      {event.tone ? <Mark tone={event.tone}>{event.detail}</Mark> : event.detail}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}
