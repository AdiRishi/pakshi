import { Option, Predicate, Schema } from "effect";

import type { recordTokens } from "./tokens.js";
import type { FieldType, RecordQuery, Values } from "./types.js";

const scalar = Schema.Union([Schema.String, Schema.Int]);
const bound = Schema.optionalKey(scalar);
const range = Schema.Struct({ gt: bound, gte: bound, lt: bound, lte: bound }).check(
  Schema.isMinProperties(1),
);
const filter = Schema.NullOr(Schema.Union([scalar, Schema.Array(Schema.String), range]));
const query = Schema.Struct({
  where: Schema.optionalKey(Schema.Record(Schema.String, filter).check(Schema.isMaxProperties(15))),
  orderBy: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Literals(["asc", "desc"])).check(
      Schema.isBetweenProperties(1, 5),
    ),
  ),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
  cursor: Schema.optionalKey(Schema.NonEmptyString),
}) satisfies Schema.Codec<RecordQuery>;
const decodeQuery = Schema.decodeOption(query, { onExcessProperty: "error" });
const decodeKeys = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.NullOr(scalar))));
const comparisons = [
  ["gt", ">"],
  ["gte", ">="],
  ["lt", "<"],
  ["lte", "<="],
] as const;

interface Column {
  readonly column: string;
  readonly type: FieldType;
  readonly required: boolean;
  readonly valid: (value: Values[string]) => boolean;
}

type Key = string | number | null;
type Order = { column: string; direction: "asc" | "desc" };

function after(order: Order[], keys: readonly Key[], bind: (key: Key) => string) {
  // SQLite places nulls before ascending values and after descending values.
  return order.reduceRight((rest, { column, direction }, index) => {
    const key = keys[index] ?? null;
    const parameter = bind(key);
    const beyond =
      direction === "asc"
        ? key === null
          ? `${column} IS NOT NULL`
          : `${column} > ${parameter}`
        : key === null
          ? "0"
          : `(${column} < ${parameter} OR ${column} IS NULL)`;
    return `(${beyond} OR (${column} IS ${parameter} AND ${rest}))`;
  }, "0");
}

export async function pageQuery(
  columns: ReadonlyMap<string, Column>,
  tokens: ReturnType<typeof recordTokens>,
  collection: string,
  owner: string | null,
  input: RecordQuery | string,
) {
  const decoded = decodeQuery(Predicate.isString(input) ? { cursor: input } : input);
  if (Option.isNone(decoded)) return null;
  const { where = {}, orderBy = {}, limit = 25, cursor } = decoded.value;
  const params: Key[] = [];
  const bind = (value: Key) => "?" + params.push(value);
  const clauses: string[] = [];
  if (owner !== null) clauses.push("owner = " + bind(owner));
  for (const name of Object.keys(where).sort()) {
    const field = columns.get(name);
    const value = where[name];
    if (!field || value === undefined) return null;
    if (value === null) {
      if (field.required) return null;
      clauses.push(field.column + " IS NULL");
    } else if (Predicate.isObject(value)) {
      if (field.type === "dates") return null;
      for (const [key, comparison] of comparisons) {
        const bound = value[key];
        if (bound === undefined) continue;
        if (!field.valid(bound)) return null;
        clauses.push(`${field.column} ${comparison} ${bind(bound)}`);
      }
    } else {
      if (!field.valid(value)) return null;
      const encoded =
        Predicate.isString(value) || Predicate.isNumber(value) ? value : JSON.stringify(value);
      clauses.push(field.column + " = " + bind(encoded));
    }
  }

  const order: Order[] = [];
  for (const [name, direction] of Object.entries(orderBy)) {
    const field = columns.get(name);
    if (!field || field.type === "dates") return null;
    order.push({ column: field.column, direction });
  }
  if (order.length) order.push({ column: "id", direction: "asc" });
  else order.push({ column: "created_at", direction: "desc" }, { column: "id", direction: "desc" });

  const scope = ["page", collection, JSON.stringify([owner, clauses, params, order, limit])];
  if (cursor !== undefined) {
    const keys = await tokens.read(scope, cursor);
    if (keys === null) return null;
    clauses.push(after(order, decodeKeys(keys), bind));
  }
  const condition = clauses.length ? "WHERE " + clauses.join(" AND ") : "";
  const sort = order.map(({ column, direction }) => `${column} ${direction}`).join(", ");
  return {
    sql: `${condition} ORDER BY ${sort} LIMIT ${bind(limit + 1)}`,
    params,
    limit,
    next(row: Readonly<Record<string, Key>>) {
      return tokens.sign(scope, JSON.stringify(order.map(({ column }) => row[column])));
    },
  };
}
