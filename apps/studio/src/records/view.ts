import type { Field, Fields, Filters, ListInput, StaffCollection } from "@pakshi/staff";
import { z } from "zod/mini";

const spans = ["today", "tomorrow", "week"] as const;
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
export const RecordsView = z.object({
  where: z.catch(z.optional(z.record(z.string(), Condition)), undefined),
  sort: z.catch(z.optional(z.string()), undefined),
  order: z.catch(z.optional(z.enum(["asc", "desc"])), undefined),
});
export type RecordsView = z.infer<typeof RecordsView>;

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
export function knownView({ fields }: StaffCollection, view: RecordsView): RecordsView {
  const where = Object.entries(view.where ?? {}).filter(([name, condition]) => {
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    return field && suits(field, condition);
  });
  const sorts = ["createdAt", "updatedAt", ...sortableFields(fields)];
  const known = view.sort === undefined || sorts.includes(view.sort);
  return {
    where: where.length ? Object.fromEntries(where) : undefined,
    ...(known && { sort: view.sort, order: view.order }),
  };
}

const twoDigits = (value: number) => String(value).padStart(2, "0");

function dayOf(date: Date) {
  return [date.getFullYear(), twoDigits(date.getMonth() + 1), twoDigits(date.getDate())].join("-");
}

/** Midnight in the reader's own time zone, some days after the given day. */
function midnight(day: string, later = 0) {
  const date = new Date(`${day}T00:00:00`);
  date.setDate(date.getDate() + later);
  return date;
}

function daysIn(span: Span, now: Date) {
  const today = dayOf(now);
  if (span === "week") {
    const monday = dayOf(midnight(today, -((now.getDay() + 6) % 7)));
    return { from: monday, to: dayOf(midnight(monday, 6)) };
  }
  const day = dayOf(midnight(today, span === "tomorrow" ? 1 : 0));
  return { from: day, to: day };
}

/** Both days are included. A moment belongs to the day it falls on where staff are. */
function between(
  field: Field,
  { from, to }: { from?: string | undefined; to?: string | undefined },
) {
  if (field.type === "date") return { ...(from && { gte: from }), ...(to && { lte: to }) };
  return {
    ...(from && { gte: midnight(from).toISOString() }),
    ...(to && { lt: midnight(to, 1).toISOString() }),
  };
}

function filterFor(field: Field, condition: Condition, now: Date): Filters[string] | undefined {
  if ("contains" in condition) return condition.contains ? condition : undefined;
  if ("empty" in condition) return condition;
  if ("is" in condition) return condition.is === "" ? undefined : condition.is;
  const range = between(field, "days" in condition ? daysIn(condition.days, now) : condition);
  return Object.keys(range).length ? range : undefined;
}

const sortable = new Set<Field["type"]>([
  "text",
  "select",
  "integer",
  "number",
  "money",
  "boolean",
  "date",
  "datetime",
]);

/** Names of the fields a list can follow. Every record also has the moments it was saved. */
export function sortableFields(fields: Fields) {
  return Object.keys(fields).filter((name) => {
    const field = fields[name];
    return field && sortable.has(field.type);
  });
}

export function orderOf({ sort = "createdAt", order }: RecordsView) {
  const newestFirst = sort === "createdAt" || sort === "updatedAt";
  return { sort, order: order ?? (newestFirst ? "desc" : "asc") };
}

/** Builds the query for a view that suits the collection. */
export function queryFor(
  { name, fields }: StaffCollection,
  view: RecordsView,
  now: Date,
): ListInput {
  const where = Object.entries(view.where ?? {}).flatMap(([field, condition]) => {
    const definition = fields[field];
    const filter = definition && filterFor(definition, condition, now);
    return filter === undefined ? [] : [[field, filter] as const];
  });
  const { sort, order } = orderOf(view);
  return {
    collection: name,
    ...(where.length && { where: Object.fromEntries(where) }),
    orderBy: { [sort]: order },
  };
}

/** The moment staff look a record up by, such as when an appointment starts. */
export function mainMoment(fields: Fields) {
  return Object.keys(fields).find((name) => fields[name]?.type === "datetime");
}
