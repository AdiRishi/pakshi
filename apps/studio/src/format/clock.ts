import { clockTimeOf, momentOf, zoned, type Clock } from "@repo/definition/time";

/** Local minute for the calendar grid. */
export const toLocalInput = (time: number, { timeZone }: Clock) => clockTimeOf(time, timeZone);

/** Keep the offset and precision when a form edits an existing moment. */
export const toMomentInput = (time: number, { timeZone }: Clock) =>
  zoned(time, timeZone).toString({ timeZoneName: "never" });

export const fromLocalInput = (text: string, { timeZone }: Clock) => momentOf(text, timeZone);

export const isElsewhere = (time: number, { timeZone }: Clock) =>
  zoned(time, timeZone).offset !==
  zoned(time, Intl.DateTimeFormat().resolvedOptions().timeZone).offset;

export const timeZoneName = ({ locale, timeZone }: Clock) =>
  new Intl.DateTimeFormat(locale, { timeZoneName: "longGeneric", timeZone })
    .formatToParts()
    .find(({ type }) => type === "timeZoneName")?.value ?? timeZone;
