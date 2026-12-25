import type { Fields } from "@repo/definition";
import type { Clock } from "@repo/definition/values";
import { wireDate, type Json } from "@repo/definition/wire";

import { readMoment, readText, type Values } from "../fields/values.ts";
import { addDays, fromLocalInput, toLocalInput } from "../format/clock.ts";

/** A year of weeks. */
const most = 52;

/** The day of a date or of a moment, on the clock of the site. */
function dayIn(value: Json | undefined, clock: Clock) {
  const time = readMoment(value);
  return time === undefined ? readText(value) : toLocalInput(time, clock).slice(0, 10);
}

const isDated = ({ kind }: Fields[string]) => kind === "date" || kind === "datetime";

/** The day that something is on: its first field that has one. */
export function dayOfEntry(fields: Fields, values: Values, clock: Clock) {
  const [name] = Object.entries(fields).find(([one, field]) => isDated(field) && values[one]) ?? [];
  return name === undefined ? undefined : dayIn(values[name], clock);
}

export const hasDay = (fields: Fields, values: Values) =>
  Object.entries(fields).some(([name, field]) => isDated(field) && Boolean(values[name]));

/** The same day of each week after this one, up to and with `until`. */
export function weeksAfter(day: string, until: string): readonly string[] {
  return Array.from({ length: most }, (_, week) => addDays(day, (week + 1) * 7)).filter(
    (one) => one <= until,
  );
}

export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/**
 * The same values some days later. A class at six stays at six when the clocks change, and all of its
 * days move together, such as when it begins and when it ends.
 */
export const movedBy = (days: number, fields: Fields, values: Values, clock: Clock): Values =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]): [string, Json] => {
      const field = fields[name];
      if (!field || !isDated(field) || !value) return [name, value];
      const time = readMoment(value);
      if (time === undefined) return [name, addDays(readText(value) ?? "", days)];
      const local = toLocalInput(time, clock);
      const moved = fromLocalInput(`${addDays(local.slice(0, 10), days)}${local.slice(10)}`, clock);
      return [name, moved === undefined ? value : wireDate(new Date(moved))];
    }),
  );
