import { useTranslation } from "react-i18next";

import { sameClock, useClock } from "../clock.ts";
import { timeZoneName } from "../format.ts";

/** Names the zone of these times, unless the reader's own clock shows the same as the site's. */
export function useTimeZoneNote() {
  const { t } = useTranslation();
  const { locale, timeZone } = useClock();
  /** A time that nobody has chosen yet counts as now. */
  return (chosen: readonly (number | undefined)[]) => {
    const times = chosen.map((time) => time ?? Date.now());
    if (timeZone !== undefined && sameClock(times, timeZone, undefined)) return undefined;
    const zone = timeZoneName(locale, timeZone);
    return times.length
      ? t(timeZone === undefined ? "timeZone.own" : "timeZone.site", { zone })
      : undefined;
  };
}

/** Stands above a list. */
export function TimeZoneNote({
  times,
  className,
}: {
  times: readonly number[];
  className?: string;
}) {
  const note = useTimeZoneNote()(times);
  return note && <p className={className}>{note}</p>;
}
