import { dayText, timeOfDayText } from "@repo/definition/time";
import { isSameMonth } from "@ui-sdk/core/date";
import { Button as BaseButton } from "@ui-sdk/react/button";
import clsx from "clsx";

import { PlainLink } from "../actions/text-link.tsx";
import { useUi } from "../app/context.ts";
import { useEventText, type DaysProps } from "./calendar.tsx";
import { eventsOn } from "./days.ts";

const mostInDay = 3;

/** The weeks of a month. A press on a day opens its week. */
export function Month(props: DaysProps) {
  const { label, days, today, events, linkTo, view, onView, isByDay = false } = props;
  const { language, texts } = useUi();
  const describe = useEventText(isByDay);
  const weekday = new Intl.DateTimeFormat(language, { weekday: "short", timeZone: "UTC" });
  const weeks = Array.from({ length: days.length / 7 }, (_, at) => days.slice(at * 7, at * 7 + 7));
  return (
    <table
      aria-label={label}
      className="border-border bg-background w-full table-fixed border-collapse border"
    >
      <thead>
        <tr>
          {days.slice(0, 7).map((day) => (
            <th
              key={day}
              scope="col"
              className="text-muted-foreground p-2 text-start text-xs font-normal"
            >
              {weekday.format(new Date(day))}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((week) => (
          <tr key={week[0]}>
            {week.map((day) => {
              const here = eventsOn(events, day);
              const most = isByDay ? here.length : mostInDay;
              const more = here.length - most;
              return (
                <td
                  key={day}
                  className={clsx(
                    "border-border h-28 border p-1 align-top",
                    !isSameMonth(day, view.day) && "bg-muted text-muted-foreground",
                  )}
                >
                  {isByDay ? (
                    <time
                      dateTime={day}
                      aria-label={dayText(day, language, today)}
                      aria-current={day === today ? "date" : undefined}
                      className="aria-[current=date]:bg-foreground aria-[current=date]:text-background inline-grid h-6 min-w-6 place-items-center px-1 tabular-nums"
                    >
                      {Number(day.slice(8))}
                    </time>
                  ) : (
                    <BaseButton
                      data-variant="quiet"
                      aria-label={dayText(day, language, today)}
                      aria-current={day === today ? "date" : undefined}
                      className="aria-[current=date]:bg-foreground aria-[current=date]:text-background h-6 min-w-6 px-1 tabular-nums"
                      onClick={() => onView({ day, span: "week" })}
                    >
                      {Number(day.slice(8))}
                    </BaseButton>
                  )}
                  <ul className="m-0 grid list-none gap-0.5 p-0">
                    {here.slice(0, most).map((event) => (
                      <li key={event.id} data-tone={event.tone} className="ui-event truncate">
                        <PlainLink
                          link={linkTo(event)}
                          aria-label={describe(event)}
                          className="hover:underline"
                        >
                          {!isByDay && (
                            <span className="text-muted-foreground me-1 tabular-nums">
                              {event.start.startsWith(day)
                                ? timeOfDayText(event.start.slice(11, 16), language)
                                : texts.calendar.goesOn}
                            </span>
                          )}
                          {event.title}
                        </PlainLink>
                      </li>
                    ))}
                  </ul>
                  {more > 0 && (
                    <BaseButton
                      data-variant="plain"
                      aria-label={`${dayText(day, language, today)}: ${texts.calendar.more(more)}`}
                      className="text-muted-foreground px-1 text-xs hover:underline"
                      onClick={() => onView({ day, span: "week" })}
                    >
                      {texts.calendar.more(more)}
                    </BaseButton>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
