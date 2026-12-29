import type { FieldDefinition } from "@repo/definition";
import { dayOf, type Clock } from "@repo/definition/values";
import { wireDate, wireMoney, type Json } from "@repo/definition/wire";
import type { Column, FilterValue, ListView, OpenDays } from "@repo/ui";
import * as z from "zod/mini";

import { addDays, fromLocalInput } from "../format/clock.ts";
import type { Collection } from "../shell/site.ts";
import { daysOf, isPeriod } from "./periods.ts";

const Choices = z.object({ choices: z.array(z.string()) });
const Picked = z.object({ picked: z.array(z.object({ value: z.string(), label: z.string() })) });
const Range = z.object({ days: z.tuple([z.nullable(z.string()), z.nullable(z.string())]) });
const Named = z.object({ period: z.string() });
const Numbers = z.object({ from: z.nullable(z.number()), to: z.nullable(z.number()) });
const Filters = z.record(z.string(), z.union([Choices, Picked, Range, Named, Numbers]));

/** Stands for a field that nobody has filled in. */
export const nothing = "";

/** What a list shows. It is in the address, so that Back and a shared link show the same. */
const Search = z.object({
  /** One of the lists that stand above the table, such as those that wait. */
  list: z.catch(z.optional(z.string()), undefined),
  q: z.catch(z.optional(z.string()), undefined),
  filters: z.catch(z.optional(Filters), undefined),
  sort: z.catch(z.optional(z.object({ by: z.string(), isDescending: z.boolean() })), undefined),
  columns: z.catch(z.optional(z.array(z.string())), undefined),
  /** The answer of a form that stands beside the table. */
  open: z.catch(z.optional(z.string()), undefined),
});
export interface ListAddress {
  readonly list?: string | undefined;
  readonly q?: string | undefined;
  readonly filters?: ListView["filters"] | undefined;
  readonly sort?: NonNullable<ListView["sort"]> | undefined;
  readonly columns?: readonly string[] | undefined;
  readonly open?: string | undefined;
}
export const readAddress = (search: z.input<typeof Search>): ListAddress => Search.parse(search);

export const toView = ({ list, q, filters, sort, columns }: ListAddress, first: string) => ({
  id: list ?? first,
  search: q ?? "",
  filters: filters ?? {},
  sort: sort ?? null,
  columns: columns ?? null,
});

export const toAddress = ({ id, search, filters, sort, columns }: ListView) =>
  ({
    list: id,
    ...(search && { q: search }),
    ...(Object.keys(filters).length > 0 && { filters }),
    ...(sort && { sort }),
    ...(columns && { columns }),
  }) satisfies ListAddress;

const Stored = z.record(z.string(), z.json());
/** The same for a list that the team keeps, which `readAddress` reads again. */
export const toStored = (view: ListView) => Stored.parse(toAddress(view));

type Compared = Pick<Collection, "fields" | "filters" | "owned">;

/** The database would sort a reference by its ID, which means nothing to anybody. */
export const canSort = ({ fields, filters }: Pick<Compared, "fields" | "filters">, name: string) =>
  filters.includes(name) && fields[name]?.kind !== "reference";

/** Whether the server compares the field with one choice only. */
export const takesOne = (field: FieldDefinition) =>
  field.kind === "boolean" || ("many" in field && field.many === true);

/** What the server can be asked for, so that the page doesn't say more than that. */
function askable(field: FieldDefinition | undefined, value: FilterValue): FilterValue {
  if (!field) return value;
  if ("picked" in value) return takesOne(field) ? { picked: value.picked.slice(0, 1) } : value;
  if (!("choices" in value)) return value;
  const { choices } = value;
  if (takesOne(field)) return { choices: choices.slice(0, 1) };
  return choices.length > 1 ? { choices: choices.filter((one) => one !== nothing) } : value;
}

/** Without what an old address asks for and isn't there any more: a list, a filter or an order. */
export function stillThere(
  { list, filters = {}, sort, ...address }: ListAddress,
  collection: Compared,
  lists: readonly { readonly id: string }[],
): ListAddress {
  const known = Object.entries(filters)
    .filter(([, value]) => !("period" in value) || isPeriod(value.period))
    .filter(
      ([name]) => collection.filters.includes(name) || (collection.owned && name === "accountId"),
    )
    .map(([name, value]) => [name, askable(collection.fields[name], value)] as const);
  return {
    ...address,
    ...(lists.some(({ id }) => id === list) && { list }),
    ...(known.length > 0 && { filters: Object.fromEntries(known) }),
    ...(sort && canSort(collection, sort.by) && { sort }),
  };
}

/** Without the columns that the list doesn't have. */
export const withKnownColumns = (
  { columns, ...address }: ListAddress,
  known: readonly Pick<Column<never>, "name">[],
): ListAddress => ({
  ...address,
  ...(columns && { columns: columns.filter((name) => known.some((one) => one.name === name)) }),
});

type Where = Record<string, Json>;

/** The days that somebody chose for a filter, as they are today. */
export function daysIn(value: FilterValue | undefined, { timeZone }: Clock): OpenDays {
  if (value && "days" in value) return value.days;
  const isNamed = value && "period" in value && isPeriod(value.period);
  return isNamed ? daysOf(value.period, dayOf(Date.now(), timeZone)) : [null, null];
}

/** When the days of a filter begin and end, by the clock of the site. */
export function boundsOf(value: FilterValue, clock: Clock): readonly [Date | null, Date | null] {
  const [from, until] = daysIn(value, clock);
  const midnight = (day: string) =>
    new Date(fromLocalInput(`${day}T00:00`, clock) ?? Date.parse(day));
  return [
    from === null ? null : midnight(from),
    until === null ? null : midnight(addDays(until, 1)),
  ];
}

function valueOf(field: FieldDefinition, value: FilterValue, clock: Clock): Json | undefined {
  if ("choices" in value || "picked" in value) {
    const chosen = "choices" in value ? value.choices : value.picked.map((one) => one.value);
    const [first] = chosen;
    if (first === undefined) return undefined;
    if (first === nothing) return null;
    if (field.kind === "boolean") return first === "true";
    if ("many" in field && field.many) return { has: first };
    return chosen.length > 1 ? { in: chosen } : first;
  }
  if ("days" in value || "period" in value) {
    if (field.kind === "date") {
      const [from, until] = daysIn(value, clock);
      return { ...(from !== null && { gte: from }), ...(until !== null && { lte: until }) };
    }
    const [begins, ends] = boundsOf(value, clock);
    return {
      ...(begins && { gte: wireDate(begins) }),
      ...(ends && { lt: wireDate(ends) }),
    };
  }
  const bound = (one: number) => (field.kind === "money" ? wireMoney(one, field.currency) : one);
  return {
    ...(value.from !== null && { gte: bound(value.from) }),
    ...(value.to !== null && { lte: bound(value.to) }),
  };
}

export const contentDates = [
  { name: "publishedAt", label: "onlineSince" },
  { name: "updatedAt", label: "lastChange" },
] as const;

const system = new Map<string, FieldDefinition>([
  ["createdAt", { kind: "datetime" }],
  ...contentDates.map(({ name }) => [name, { kind: "datetime" }] as const),
  ["accountId", { kind: "reference", to: "accounts" }],
]);

/** The filters of a view as the server takes them. */
export function whereOf(
  { fields }: Pick<Collection, "fields">,
  filters: ListView["filters"],
  clock: Clock,
): Where {
  return Object.fromEntries(
    Object.entries(filters).flatMap(([name, value]) => {
      const field = fields[name] ?? system.get(name);
      const wanted = field && valueOf(field, value, clock);
      return wanted === undefined ? [] : [[name, wanted] as const];
    }),
  );
}
