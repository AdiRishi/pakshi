import type { Field, Filters, PageEntry, PageQuery, Row } from "@pakshi/staff";
import { z } from "zod/mini";

import { addDays, dayOf, startOfDay } from "../clock.ts";

const spans = ["upcoming", "today", "tomorrow", "week"] as const;
export type Span = (typeof spans)[number];

/** What staff look for in one field. An unfinished condition, such as an empty text, finds all. */
const Condition = z.union([
  z.strictObject({ is: z.union([z.string(), z.number(), z.boolean()]) }),
  z.strictObject({ contains: z.string() }),
  z.strictObject({ empty: z.literal(true) }),
  z.strictObject({ days: z.enum(spans) }),
  z.strictObject({ from: z.optional(z.string()), to: z.optional(z.string()) }),
]);
export type Condition = z.infer<typeof Condition>;

/** The list's filters and order, as its address holds them. */
export const PageView = z.object({
  where: z.catch(z.optional(z.record(z.string(), Condition)), undefined),
  sort: z.catch(z.optional(z.string()), undefined),
  order: z.catch(z.optional(z.enum(["asc", "desc"])), undefined),
});
export type PageView = z.infer<typeof PageView>;

export type Method = "contains" | "is" | "yes" | "no" | Span | "between" | "empty";

export function methodsFor(field: Field): readonly Method[] {
  switch (field.type) {
    case "text":
      return ["contains", "empty"];
    case "select":
    case "integer":
    case "number":
    case "money":
    case "reference":
      return ["is", "empty"];
    case "boolean":
      return ["yes", "no", "empty"];
    case "date":
    case "datetime":
      return [...spans, "between", "empty"];
    default:
      return ["empty"];
  }
}

export function startCondition(method: Method): Condition {
  switch (method) {
    case "contains":
      return { contains: "" };
    case "is":
      return { is: "" };
    case "yes":
    case "no":
      return { is: method === "yes" };
    case "empty":
      return { empty: true };
    case "between":
      return {};
    default:
      return { days: method };
  }
}

export function methodOf(condition: Condition): Method {
  if ("contains" in condition) return "contains";
  if ("empty" in condition) return "empty";
  if ("days" in condition) return condition.days;
  if ("is" in condition) {
    if (condition.is === true) return "yes";
    return condition.is === false ? "no" : "is";
  }
  return "between";
}

const Day = z.iso.date();
const Moment = z.catch(z.optional(z.iso.datetime()), undefined);

/** Whether a field can use this condition. An address can be old, or typed by hand. */
function suits(field: Field, condition: Condition) {
  if (!methodsFor(field).includes(methodOf(condition))) return false;
  if ("is" in condition && condition.is !== "") {
    if (field.type === "select") return field.options.some((option) => option === condition.is);
    const numeric = field.type !== "reference" && field.type !== "boolean";
    return !numeric || Number.isFinite(condition.is);
  }
  if ("from" in condition || "to" in condition)
    return [condition.from, condition.to].every(
      (day) => day === undefined || Day.safeParse(day).success,
    );
  return true;
}

/** Leaves out whatever this release's fields cannot use, so that the rest still works. */
export function knownView({ fields, filters, sorts }: PageEntry, view: PageView): PageView {
  const where = Object.entries(view.where ?? {}).filter(([name, condition]) => {
    const field = filters.includes(name) ? fields[name] : undefined;
    return field && suits(field, condition);
  });
  const known = view.sort === undefined || sorts.includes(view.sort);
  return {
    where: where.length ? Object.fromEntries(where) : undefined,
    ...(known && { sort: view.sort, order: view.order }),
  };
}

/** Whose clock says when a day begins, and what it says now. */
export interface Today {
  readonly now: number;
  readonly timeZone: string | undefined;
}

function daysIn(span: Span, { now, timeZone }: Today) {
  const today = dayOf(now, timeZone);
  if (span === "upcoming") return { from: today };
  if (span === "week") {
    const monday = addDays(today, -((new Date(today).getUTCDay() + 6) % 7));
    return { from: monday, to: addDays(monday, 6) };
  }
  const day = addDays(today, span === "tomorrow" ? 1 : 0);
  return { from: day, to: day };
}

/** Both days are included. A moment belongs to the day it falls on by the same clock. */
function between(
  field: Field,
  { from, to }: { from?: string | undefined; to?: string | undefined },
  { timeZone }: Today,
) {
  const start = (day: string) => new Date(startOfDay(day, timeZone)).toISOString();
  if (field.type === "date") return { ...(from && { gte: from }), ...(to && { lte: to }) };
  return {
    ...(from && { gte: start(from) }),
    ...(to && { lt: start(addDays(to, 1)) }),
  };
}

function filterFor(field: Field, condition: Condition, today: Today): Filters[string] | undefined {
  if ("contains" in condition) return condition.contains ? condition : undefined;
  if ("empty" in condition) return condition;
  if ("is" in condition) return condition.is === "" ? undefined : condition.is;
  const range = between(
    field,
    "days" in condition ? daysIn(condition.days, today) : condition,
    today,
  );
  return Object.keys(range).length ? range : undefined;
}

/** A list without an order of its own shows what was added last, if the module can do that. */
export function orderOf({ sorts, orderBy = {} }: PageEntry, { sort, order }: PageView) {
  const [usual] = Object.keys(orderBy);
  const by = sort ?? usual ?? (sorts.includes("createdAt") ? "createdAt" : undefined);
  if (by === undefined) return {};
  const newestFirst = by === "createdAt" || by === "updatedAt";
  const direction = orderBy[by] ?? (newestFirst ? "desc" : "asc");
  return { sort: by, order: order ?? direction } as const;
}

/** Builds the query for a view that suits the page. */
export function queryFor(page: PageEntry, view: PageView, today: Today): PageQuery {
  const where = Object.entries(view.where ?? {}).flatMap(([name, condition]) => {
    const field = page.fields[name];
    const filter = field && filterFor(field, condition, today);
    return filter === undefined ? [] : [[name, filter] as const];
  });
  const { sort, order } = orderOf(page, view);
  return {
    ...(where.length && { where: Object.fromEntries(where) }),
    ...(sort !== undefined && { orderBy: { [sort]: order } }),
  };
}

const isDays = (condition: Condition) =>
  "days" in condition || "from" in condition || "to" in condition;

/** Every moment that depends on the clock: those in the rows, and now if a filter names a day. */
export function momentsIn({ fields }: PageEntry, { where = {} }: PageView, rows: readonly Row[]) {
  const zoned = Object.keys(fields).filter((name) => fields[name]?.type === "datetime");
  const moments = rows.flatMap((row) =>
    ["createdAt", ...zoned].flatMap((name) => Moment.parse(row[name]) ?? []),
  );
  const filtered = zoned.some((name) => {
    const condition = where[name];
    return condition !== undefined && isDays(condition);
  });
  return [...moments.map((moment) => Date.parse(moment)), ...(filtered ? [Date.now()] : [])];
}

/** The moment staff look a row up by, such as when an appointment starts. */
export function mainMoment({ fields, filters, sorts }: PageEntry) {
  return filters.find((name) => fields[name]?.type === "datetime" && sorts.includes(name));
}
