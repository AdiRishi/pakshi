import { clockTimeOf, momentOf, zoned, type Clock } from "@repo/definition/time";

/** Local minute for the calendar grid. */
export const toLocalInput = (time: number, { timeZone }: Clock) => clockTimeOf(time, timeZone);

/** Keep the offset and precision when a form edits an existing moment. */
export const toMomentInput = (time: number, { timeZone }: Clock) =>
  zoned(time, timeZone).toString({ timeZoneName: "never" });

export const fromLocalInput = (text: string, { timeZone }: Clock) => momentOf(text, timeZone);

/** A drag changes the minute shown on the grid. Keep the original precision and prefer its offset. */
export function moveToMinute(time: number, minute: string, { timeZone }: Clock) {
  const { year, month, day, hour, minute: at } = Temporal.PlainDateTime.from(minute);
  const moved = zoned(time, timeZone).with(
    { year, month, day, hour, minute: at },
    { offset: "prefer" },
  );
  return clockTimeOf(moved.epochMilliseconds, timeZone) === minute
    ? moved.epochMilliseconds
    : undefined;
}

export const isElsewhere = (time: number, { timeZone }: Clock) =>
  zoned(time, timeZone).offset !==
  zoned(time, Intl.DateTimeFormat().resolvedOptions().timeZone).offset;

export const timeZoneName = ({ locale, timeZone }: Clock) =>
  new Intl.DateTimeFormat(locale, { timeZoneName: "longGeneric", timeZone })
    .formatToParts()
    .find(({ type }) => type === "timeZoneName")?.value ?? timeZone;
