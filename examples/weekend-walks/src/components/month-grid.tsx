import type { ComponentProps, ReactNode } from "react";

import { formatDay, weekdays, weeksOf } from "../dates";
import type { Locale } from "../locale";

interface MonthGridProps extends Omit<ComponentProps<"table">, "children"> {
  month: string;
  locale: Locale;
  children: (day: string) => ReactNode;
}

export function MonthGrid({ month, locale, children, ...props }: MonthGridProps) {
  return (
    <table {...props} className="month-grid">
      <thead>
        <tr>
          {weekdays.map((day) => (
            <th
              key={day}
              scope="col"
              aria-label={formatDay(day, locale, { weekday: "long" })}
              className="font-medium"
            >
              {formatDay(day, locale, { weekday: "narrow" })}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeksOf(month).map((week, index) => (
          <tr key={index}>
            {week.map((day, weekday) => (
              <td key={weekday}>{day && children(day)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
