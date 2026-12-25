import { dayText, timeOfDayText } from "@repo/definition";
import { Button as BaseButton } from "@ui-sdk/react/button";
import { renderElement } from "@ui-sdk/react/primitive";
import clsx from "clsx";

import { useUi } from "../app/context.ts";
import { isInMonth } from "./agenda.tsx";
import { useEventText, type DaysProps } from "./calendar.tsx";

const mostInDay = 3;

/** The weeks of a month. A press on a day opens its week. */
export function Month({ label, days, today, events, linkTo, view, onView }: DaysProps) {
  const { language, texts } = useUi();
  const describe = useEventText();
  const weekday = new Intl.DateTimeFormat(language, { weekday: "short", timeZone: "UTC" });
  const weeks = Array.from({ length: days.length / 7 }, (_, at) => days.slice(at * 7, at * 7 + 7));
  return (
    <table aria-label={label} className="border-border w-full table-fixed border-collapse border">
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
              const here = events
                .filter(({ start }) => start.startsWith(day))
                .toSorted((one, other) => one.start.localeCompare(other.start));
              const more = here.length - mostInDay;
              return (
                <td
                  key={day}
                  className={clsx(
                    "border-border h-28 border p-1 align-top",
                    !isInMonth(day, view.day) && "bg-muted text-muted-foreground",
                  )}
                >
                  <BaseButton
                    data-variant="quiet"
                    aria-label={dayText(day, language)}
                    aria-current={day === today ? "date" : undefined}
                    className="aria-[current=date]:bg-foreground aria-[current=date]:text-background h-6 min-w-6 px-1 tabular-nums"
                    onClick={() => onView({ day, span: "week" })}
                  >
                    {Number(day.slice(8))}
                  </BaseButton>
                  <ul className="m-0 grid list-none gap-0.5 p-0">
                    {here.slice(0, mostInDay).map((event) => (
                      <li key={event.id} data-tone={event.tone} className="ui-event truncate">
                        {renderElement(
                          "a",
                          {
                            "aria-label": describe(event),
                            className: "no-underline hover:underline",
                            children: (
                              <>
                                <span className="text-muted-foreground tabular-nums">
                                  {timeOfDayText(event.start.slice(11, 16), language)}
                                </span>{" "}
                                {event.title}
                              </>
                            ),
                          },
                          linkTo(event),
                        )}
                      </li>
                    ))}
                  </ul>
                  {more > 0 && (
                    <p className="text-muted-foreground px-1 text-xs">
                      {texts.calendar.more(more)}
                    </p>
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
