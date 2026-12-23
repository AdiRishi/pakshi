import { formatDay, weekdays, weeksOf } from "../dates";
import type { Locale } from "../locale";

interface MonthGridProps {
  month: string;
  days: ReadonlySet<string>;
  locale: Locale;
  labelledBy: string;
}

export function MonthGrid({ month, days, locale, labelledBy }: MonthGridProps) {
  return (
    <table aria-labelledby={labelledBy} className="month-grid">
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
              <td key={weekday}>
                {day &&
                  (days.has(day) ? (
                    <a
                      href={`#${day}`}
                      aria-label={formatDay(day, locale, { day: "numeric", month: "long" })}
                    >
                      {Number(day.slice(-2))}
                    </a>
                  ) : (
                    Number(day.slice(-2))
                  ))}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
