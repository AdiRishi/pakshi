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

/** The dates that somebody has filled in. */
const filledIn = (fields: Fields, values: Values) =>
  Object.entries(fields).filter(
    ([name, field]) =>
      (field.kind === "date" || field.kind === "datetime") &&
      !isSetBySite(field) &&
      Boolean(values[name]),
  );

export const hasDay = (fields: Fields, values: Values) => filledIn(fields, values).length > 0;

export interface Dates {
  /** The day that something is on: its first field that has one. */
  readonly day: string;
  /** The fields that move with that day: its own, and an end within a week of it. */
  readonly moving: readonly string[];
  /** The others, such as a date of birth. */
  readonly staying: readonly string[];
}

export function datesOf(fields: Fields, values: Values, clock: Clock): Dates | undefined {
  const all = filledIn(fields, values);
  const [first] = all;
  if (!first) return undefined;
  const [own, { kind }] = first;
  const day = dayIn(values[own], clock);
  const isMoving = ([name, field]: typeof first) => {
    const other = dayIn(values[name], clock);
    return name === own || (field.kind === kind && other >= day && other <= addDays(day, 7));
  };
  return {
    day,
    moving: all.filter(isMoving).map(([name]) => name),
    staying: all.filter((one) => !isMoving(one)).map(([name]) => name),
  };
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
export const movedBy = (
  days: number,
  { moving }: Pick<Dates, "moving">,
  values: Values,
  clock: Clock,
): Values =>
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
