/** How this reader sees a moment: in their language, on the clock of the site. */
export interface Clock {
  readonly locale: string;
  readonly timeZone: string;
}

/** What a clock there shows, as "2026-12-24T09:30:00". */
function wallTime(time: number, timeZone: string) {
  const options = { dateStyle: "short", timeStyle: "medium", timeZone } as const;
  // Swedish writes a date the ISO way.
  return new Date(time).toLocaleString("sv-SE", options).replace(" ", "T");
}

/**
 * The moment when a clock there shows this. If the clocks skip it, they have moved on by as much.
 * If they show it twice, it is the first time.
 */
function momentAt(wall: string, timeZone: string) {
  const wanted = Date.parse(`${wall}Z`);
  const read = (time: number) => Date.parse(`${wallTime(time, timeZone)}Z`);
  // The clocks may change that day, so try the offsets of the day before and the day after.
  const using = (time: number) => wanted - (read(time) - time);
  const [before, after] = [using(wanted - 86_400_000), using(wanted + 86_400_000)];
  return read(before) !== wanted && read(after) === wanted ? after : before;
}

export const dayOf = (time: number, timeZone: string) => wallTime(time, timeZone).slice(0, 10);

export function addDays(day: string, days: number) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** What `<input type="datetime-local">` shows and gives has no zone, so it is what this clock says. */
export const toLocalInput = (time: number, { timeZone }: Clock) =>
  Number.isNaN(time) ? "" : wallTime(time, timeZone).slice(0, 16);

export function fromLocalInput(text: string, { timeZone }: Clock) {
  const time = momentAt(text.length === 16 ? `${text}:00` : text, timeZone);
  return Number.isNaN(time) ? undefined : time;
}

/** Whether the reader's own clock shows something else than the site's. */
export const isElsewhere = (time: number, { timeZone }: Clock) =>
  wallTime(time, timeZone) !== wallTime(time, Intl.DateTimeFormat().resolvedOptions().timeZone);

export const timeZoneName = ({ locale, timeZone }: Clock) =>
  new Intl.DateTimeFormat(locale, { timeZoneName: "longGeneric", timeZone })
    .formatToParts()
    .find(({ type }) => type === "timeZoneName")?.value ?? timeZone;
