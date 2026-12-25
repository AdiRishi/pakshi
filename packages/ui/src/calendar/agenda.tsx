import { dayText, timeOfDayText } from "@repo/definition";
import { renderElement } from "@ui-sdk/react/primitive";

import { useUi } from "../app/context.ts";
import { Mark } from "../page/mark.tsx";
import { Empty } from "../page/states.tsx";
import type { DaysProps } from "./calendar.tsx";

/** The events below each other, for a phone. */
export function Agenda({ days, today, events, linkTo, view }: DaysProps) {
  const { language, texts } = useUi();
  // A month also has days of the ones around it, which fill up its weeks.
  const shown = view.span === "month" ? days.filter((day) => isInMonth(day, view.day)) : days;
  const filled = shown.flatMap((day) => {
    const here = events
      .filter(({ start }) => start.startsWith(day))
      .toSorted((one, other) => one.start.localeCompare(other.start));
    return here.length || day === today ? [{ day, here }] : [];
  });
  if (!filled.length) return <Empty title={texts.calendar.nothing} />;
  return (
    <ol className="border-border m-0 list-none border-t p-0">
      {filled.map(({ day, here }) => (
        <li key={day} className="border-border grid gap-2 border-b py-3">
          <h3 className="text-muted-foreground text-xs">
            {day === today
              ? `${texts.calendar.today}, ${dayText(day, language)}`
              : dayText(day, language)}
          </h3>
          {here.length === 0 && <p>{texts.calendar.nothing}</p>}
          <ul className="m-0 grid list-none gap-2 p-0">
            {here.map((event) => (
              <li key={event.id} className="relative grid grid-cols-[4.5rem_minmax(0,1fr)]">
                <span className="tabular-nums">
                  {timeOfDayText(event.start.slice(11, 16), language)}
                </span>
                <span>
                  {renderElement(
                    "a",
                    {
                      className: "font-medium no-underline after:absolute after:inset-0",
                      children: event.title,
                    },
                    linkTo(event),
                  )}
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

export const isInMonth = (day: string, month: string) => day.slice(0, 7) === month.slice(0, 7);
