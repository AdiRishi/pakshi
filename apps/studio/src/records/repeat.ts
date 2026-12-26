import type { Fields } from "@repo/definition";
import type { Clock } from "@repo/definition/values";
import { wireDate, type Json } from "@repo/definition/wire";
import type { StaffRefusal } from "@repo/staff-client";

import { readMoment, readText, type Values } from "../fields/values.ts";
import { addDays, fromLocalInput, toLocalInput } from "../format/clock.ts";
import { isSetBySite } from "./use-record-form.ts";

/** A year of weeks. */
const most = 52;

/** The day of a date or of a moment, on the clock of the site. */
function dayIn(value: Json | undefined, clock: Clock) {
  const time = readMoment(value);
  return time === undefined ? (readText(value) ?? "") : toLocalInput(time, clock).slice(0, 10);
}

/** The dates that somebody has filled in, in the order of the fields. */
export const datesIn = (fields: Fields, values: Values) =>
  Object.entries(fields).flatMap(([name, field]) =>
    (field.kind === "date" || field.kind === "datetime") && !isSetBySite(field) && values[name]
      ? [name]
      : [],
  );

export interface Dates {
  readonly day: string;
  /** The fields that move with that day: its own, and an end within a week of it. */
  readonly moving: readonly string[];
}

/** The day of one of its dates, and what moves with it. */
export function datesFrom(start: string, fields: Fields, values: Values, clock: Clock): Dates {
  const day = dayIn(values[start], clock);
  const isMoving = (name: string) => {
    const other = dayIn(values[name], clock);
    const isAlike = fields[name]?.kind === fields[start]?.kind;
    return name === start || (isAlike && other >= day && other <= addDays(day, 7));
  };
  return { day, moving: datesIn(fields, values).filter(isMoving) };
}

/** The dates that something can repeat by, without an end that moves with another one. */
export function startsIn(fields: Fields, values: Values, clock: Clock): readonly string[] {
  const all = datesIn(fields, values);
  return all.filter(
    (name, at) =>
      !all.slice(0, at).some((one) => datesFrom(one, fields, values, clock).moving.includes(name)),
  );
}

/** The same day of each week after this one, up to and with `until`. */
export function weeksAfter(day: string, until: string): readonly string[] {
  return Array.from({ length: most }, (_, week) => addDays(day, (week + 1) * 7)).filter(
    (one) => one <= until,
  );
}

export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The same values some days later. A class at six stays at six when the clocks change. */
export const movedBy = (days: number, { moving }: Dates, values: Values, clock: Clock): Values =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]): [string, Json] => {
      if (!moving.includes(name)) return [name, value];
      const time = readMoment(value);
      if (time === undefined) return [name, addDays(readText(value) ?? "", days)];
      const local = toLocalInput(time, clock);
      const moved = fromLocalInput(`${addDays(local.slice(0, 10), days)}${local.slice(10)}`, clock);
      return [name, moved === undefined ? value : wireDate(new Date(moved))];
    }),
  );

/** Whether a copy is there already, from a try whose answer never came or that got no further. */
export const wasSavedBefore = ({ code, fields }: StaffRefusal) =>
  code === "duplicate" && fields.includes("id");
