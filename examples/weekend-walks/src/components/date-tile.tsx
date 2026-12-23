import { formatDay } from "../dates";
import type { Locale } from "../locale";

interface DateTileProps {
  day: string;
  locale: Locale;
  confirmed?: boolean;
}

export function DateTile({ day, locale, confirmed = false }: DateTileProps) {
  return (
    <time dateTime={day} data-confirmed={confirmed || undefined} className="date-tile">
      <span className="sr-only">{formatDay(day, locale, { dateStyle: "full" })}</span>
      <span aria-hidden>{formatDay(day, locale, { weekday: "short" })}</span>
      <span aria-hidden className="text-4xl leading-none font-extrabold tracking-[-0.06em]">
        {Number(day.slice(-2))}
      </span>
      <span aria-hidden>{formatDay(day, locale, { month: "short", year: "numeric" })}</span>
    </time>
  );
}
