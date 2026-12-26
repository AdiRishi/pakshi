import type { FieldDefinition } from "@repo/definition";
import type { Clock } from "@repo/definition/values";
import { wireDate, wireMoney, type Json } from "@repo/definition/wire";
import type { FilterValue, ListView } from "@repo/ui";
import * as z from "zod/mini";

import { addDays, fromLocalInput } from "../format/clock.ts";
import type { Collection } from "../shell/site.ts";

const Choices = z.object({ choices: z.array(z.string()) });
const Picked = z.object({ picked: z.array(z.object({ value: z.string(), label: z.string() })) });
const Range = z.object({ days: z.tuple([z.string(), z.string()]) });
const Numbers = z.object({ from: z.nullable(z.number()), to: z.nullable(z.number()) });
const Filters = z.record(z.string(), z.union([Choices, Picked, Range, Numbers]));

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

export const toAddress = ({ id, search, filters, sort, columns }: ListView): ListAddress => ({
  list: id,
  ...(search && { q: search }),
  ...(Object.keys(filters).length > 0 && { filters }),
  ...(sort && { sort }),
  ...(columns && { columns }),
});

/** The database would sort a reference by its ID, which means nothing to anybody. */
export const canSort = ({ fields, filters }: Collection, name: string) =>
  filters.includes(name) && fields[name]?.kind !== "reference";

/** Without what an old address asks for and isn't there any more: a list, a filter or an order. */
export function stillThere(
  { list, filters = {}, sort, ...address }: ListAddress,
  collection: Collection,
  lists: readonly { readonly id: string }[],
): ListAddress {
  const known = Object.entries(filters).filter(
    ([name]) => collection.filters.includes(name) || (collection.owned && name === "accountId"),
  );
  return {
    ...address,
    ...(lists.some(({ id }) => id === list) && { list }),
    ...(known.length > 0 && { filters: Object.fromEntries(known) }),
    ...(sort && canSort(collection, sort.by) && { sort }),
  };
}

type Where = Record<string, Json>;

/** Stands for a field that nobody has filled in. */
export const nothing = "";

function valueOf(field: FieldDefinition, value: FilterValue, clock: Clock): Json | undefined {
  if ("choices" in value || "picked" in value) {
    const chosen = "choices" in value ? value.choices : value.picked.map((one) => one.value);
    const [first] = chosen;
    if (first === undefined) return undefined;
    if (field.kind === "boolean") return chosen.length > 1 ? undefined : first === "true";
    if (chosen.includes(nothing)) return null;
    if ("many" in field && field.many) return { has: first };
    return chosen.length > 1 ? { in: chosen } : first;
  }
  if ("days" in value) {
    const [from, until] = value.days;
    if (field.kind === "date") return { gte: from, lte: until };
    const midnight = (day: string) =>
      wireDate(new Date(fromLocalInput(`${day}T00:00`, clock) ?? Date.parse(day)));
    return { gte: midnight(from), lt: midnight(addDays(until, 1)) };
  }
  const bound = (one: number) => (field.kind === "money" ? wireMoney(one, field.currency) : one);
  return {
    ...(value.from !== null && { gte: bound(value.from) }),
    ...(value.to !== null && { lte: bound(value.to) }),
  };
}

const system = new Map<string, FieldDefinition>([
  ["createdAt", { kind: "datetime" }],
  ["updatedAt", { kind: "datetime" }],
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
