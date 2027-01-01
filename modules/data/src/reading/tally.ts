import type { FieldDefinition } from "@repo/definition";
import { wireMoney, type Json } from "@repo/definition/wire";
import { type Scalar, fromScalar, holdsMany } from "@repo/fields";
import { Call, Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { valueOf } from "../conditions/sql.ts";
import { comparable } from "../conditions/tests.ts";
import type { DataInput } from "../contract/index.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { conditionsOf } from "./list.ts";
import { offsetIn } from "./local-time.ts";
import { referenceValue } from "./references.ts";
import type { Condition } from "./scope.ts";
import { isForEverybody, asksForThemselves, seenIn, sourceFor } from "./scope.ts";

type By = DataInput<"data.tally">["by"][number];
type Part = Exclude<By, string>["part"];

/** More than this is no overview any more, and hardly fits into memory. */
const mostGroups = 1000;

const Row = Schema.Record(
  Schema.String,
  Schema.NullOr(Schema.Union([Schema.String, Schema.Finite])),
);
const readRows = rowsOf(Row);
const readRange = rowsOf(
  Schema.Struct({ first: Schema.NullOr(Schema.Finite), last: Schema.NullOr(Schema.Finite) }),
);

const refuse = (
  { name }: Collection,
  field: string | readonly string[],
  message: string,
  fix?: string,
) =>
  new Refusal({
    code: "invalid",
    message,
    ...(fix !== undefined && { fix }),
    collection: name,
    fields: [field].flat(),
  });

/** A day as SQLite reads it, cut to what the group is. A week is its Monday. */
const partOf = (part: Part, day: string) =>
  ({
    day: `date(${day})`,
    week: `date(${day}, 'weekday 0', '-6 days')`,
    month: `substr(date(${day}), 1, 7)`,
    year: `substr(date(${day}), 1, 4)`,
  })[part];

/**
 * How many fit and what a field adds up to, for each group. A row has the values of its group by their
 * names. Without groups there is one row for everything.
 */
export const tally = Effect.fnUntraced(function* (input: DataInput<"data.tally">) {
  const { sql } = yield* Database;
  const { timeZone } = (yield* Call).release.definition;
  const collection = yield* seenIn(yield* findCollection(input.collection), input, input.latest);
  const wanted = yield* conditionsOf(collection, input);
  // A visitor may open some entries of a collection and not others, and a sum has all of them in it.
  const seesPrivate =
    input.withPrivate && !((yield* asksForThemselves) && isForEverybody(collection));

  const fieldFor = Effect.fnUntraced(function* (name: string, field: FieldDefinition | undefined) {
    if (!field || !("private" in field) || !field.private || seesPrivate) return;
    return yield* refuse(
      collection,
      name,
      `${collection.name}.${name} is private, and the answer would tell what it is.`,
      `If whoever gets this may know it, read it with site.system.data.${collection.name} and withPrivate: true.`,
    );
  });

  const call = yield* Call;
  const collections = yield* Collections.all;
  const groupValues: Scalar[] = [];
  const groupOf = Effect.fnUntraced(function* (by: By) {
    const name = Predicate.isString(by) ? by : by.of;
    const field = comparable(collection, name);
    yield* fieldFor(name, field);
    const value = referenceValue(
      collections,
      call,
      field,
      valueOf(collection, field ? name : "id", "e"),
      (one) => {
        groupValues.push(one);
        return "?";
      },
    );
    if (Predicate.isString(by)) {
      if (!field || holdsMany(field) || ["money", "datetime"].includes(field.kind))
        return yield* refuse(
          collection,
          name,
          `${collection.name} can't be grouped by ${name}.`,
          field?.kind === "datetime" ? `Name a part of it, as in { month: "${name}" }.` : undefined,
        );
      return { name, value, read: (one: Json) => (one === null ? null : fromScalar(field, one)) };
    }
    const { part } = by;
    if (field?.kind === "date") return { name: part, value: partOf(part, value), read: same };
    if (field?.kind !== "datetime")
      return yield* refuse(collection, name, `${collection.name}.${name} has no ${part}.`);
    const local = yield* localTimeOf(collection, value, wanted, timeZone);
    return { name: part, value: partOf(part, `${local} / 1000.0, 'unixepoch'`), read: same };
  });
  const groups = yield* Effect.forEach(input.by, groupOf);
  const names = groups.map(({ name }) => name);
  const taken = names.find((name) => name === "count" || name === "sum");
  if (taken !== undefined)
    return yield* refuse(
      collection,
      taken,
      `Each row has a ${taken} of its own, so ${collection.name} can't be grouped by a field called ${taken}.`,
      "Give the field another name.",
    );
  const twice = names.find((name, index) => names.indexOf(name) !== index);
  if (twice !== undefined)
    return yield* refuse(
      collection,
      twice,
      `${twice} is in by twice, so its rows couldn't be told apart.`,
    );

  const summed = input.sum === null ? undefined : collection.fields.get(input.sum);
  if (input.sum !== null) {
    yield* fieldFor(input.sum, summed?.field);
    if (!summed || !["number", "money", "amount"].includes(summed.field.kind))
      return yield* refuse(
        collection,
        input.sum,
        `${collection.name}.${input.sum} can't be added up, because it is no number and no amount.`,
      );
  }
  const amount = summed && valueOf(collection, summed.name, "e");
  const isMixed = summed?.field.kind === "amount";
  const columns = [
    ...groups.map(({ value }, index) => `${value} AS g${index}`),
    ...(isMixed ? [`(${amount} ->> 1) AS currency`] : []),
    "count(*) AS entries",
    ...(amount === undefined ? [] : [`sum(${isMixed ? `(${amount} ->> 0)` : amount}) AS total`]),
  ];
  const keys = [...groups.map((_, index) => `g${index}`), ...(isMixed ? ["currency"] : [])];
  const currencies = summed?.field.kind === "amount" ? summed.field.currencies : [];
  // An entry without an amount has no currency, and one can be in a currency that the field had before.
  const mostRows = mostGroups * (isMixed ? currencies.length + 2 : 1);
  const rows = yield* readRows(
    sql.unsafe(
      `SELECT ${columns.join(", ")} FROM ${sourceFor(collection, wanted)} e WHERE ${wanted.text}
        ${keys.length ? `GROUP BY ${keys.join(", ")} ORDER BY ${keys.join(", ")}` : ""}
        LIMIT ${mostRows + 1}`,
      [...groupValues, ...wanted.values],
    ),
  );
  const found = Map.groupBy(rows, (row) =>
    JSON.stringify(groups.map((_, index) => row[`g${index}`])),
  );
  if (found.size > mostGroups || rows.length > mostRows)
    return yield* refuse(
      collection,
      names,
      `There are more than 1,000 groups of ${collection.name} by ${names.join(" and ")}.`,
      "Narrow it with where, or group by something with fewer values.",
    );

  const sumOf = (all: readonly (typeof Row.Type)[]): Json => {
    if (!summed) return null;
    const { field } = summed;
    if (field.kind === "amount") {
      const totals = new Map(all.map((row) => [row["currency"], Number(row["total"])]));
      // The field may have had more currencies when a record was saved. That money still counts.
      return [...new Set([...field.currencies, ...totals.keys()])].flatMap((currency) => {
        const total = totals.get(currency ?? null);
        return Predicate.isString(currency) && total !== undefined
          ? [wireMoney(total, currency)]
          : [];
      });
    }
    const total = Number(all[0]?.["total"] ?? 0);
    // 0.1 and 0.2 are 0.30000000000000004 in SQLite, as they are in JavaScript.
    return fromScalar(
      field,
      field.kind === "number" ? Number(total.toFixed(field.decimals ?? 0)) : total,
    );
  };
  // Without groups there is one answer, also if nothing fits.
  if (!groups.length && !found.size) found.set("[]", []);
  return [...found.values()].map((all) => ({
    group: Object.fromEntries(
      groups.map(({ name, read }, index) => [name, read(all[0]?.[`g${index}`] ?? null)]),
    ),
    count: all.reduce((sum, row) => sum + Number(row["entries"]), 0),
    sum: sumOf(all),
  }));
});

const same = (value: Json) => value;

/** A moment as milliseconds of the clock on the wall there, for SQLite, which knows no time zones. */
const localTimeOf = Effect.fnUntraced(function* (
  collection: Collection,
  value: string,
  wanted: Condition,
  timeZone: string,
) {
  const { sql } = yield* Database;
  const [range] = yield* readRange(
    sql.unsafe(
      `SELECT min(${value}) AS first, max(${value}) AS last
        FROM ${sourceFor(collection, wanted)} e WHERE ${wanted.text}`,
      wanted.values,
    ),
  );
  const { first = null, last = null } = range ?? {};
  if (first === null || last === null) return value;
  const local = offsetIn(value, { first, last, timeZone });
  if (local === undefined)
    return yield* refuse(
      collection,
      [],
      "This range has too many clock changes. Choose a shorter period.",
    );
  return local;
});
