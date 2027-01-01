import { isOfShop, type Where } from "@repo/definition";
import { includedName } from "@repo/definition/check";
import { holdsMany, type Scalar } from "@repo/fields";
import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { filterOf, valueOf } from "../conditions/sql.ts";
import { readWhere } from "../conditions/tests.ts";
import { Collections, type SiteCollections } from "../schema/collections.ts";
import type { Collection, StoredField } from "../schema/layout.ts";
import { inState } from "./approved.ts";
import { referenceValue } from "./references.ts";
import { visible } from "./rows.ts";
import {
  asksForThemselves,
  isForEverybody,
  type Condition,
  type InLanguage,
  type RecordAccess,
  readableTo,
  seenIn,
  sourceFor,
} from "./scope.ts";

interface Reader {
  readonly restrict?: RecordAccess | undefined;
  readonly collections: SiteCollections;
  /** What a reference points at is found as it is published there. */
  readonly asked: InLanguage;
}

const readLines = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const readLine = Schema.decodeUnknownOption(Schema.JsonObject);

const joined = (conditions: readonly Condition[], how: "AND" | "OR"): Condition => ({
  byRow: how === "AND" ? conditions.some((one) => one.byRow) : conditions.every((one) => one.byRow),
  text: conditions.map(({ text }) => `(${text})`).join(` ${how} `),
  values: conditions.flatMap(({ values }): readonly Scalar[] => values),
});

const refuse = (collection: Collection, field: string, message: string, fix?: string) =>
  new Refusal({
    code: "invalid",
    message,
    ...(fix !== undefined && { fix }),
    collection: collection.name,
    fields: [field],
  });

/**
 * What a read of the site wants. Beside the fields of the collection, it can follow a reference, as
 * in `{ teacher: { city: "Leeds" } }`, and one line of several can be enough.
 */
export const readFilter = Effect.fnUntraced(function* (
  collection: Collection,
  where: Where,
  reader: Reader,
) {
  const { or, ...line } = where;
  const whole = yield* lineOf(collection, line, reader);
  if (or === undefined) return whole;
  const lines = Option.getOrUndefined(readLines(or));
  if (!lines)
    return yield* refuse(
      collection,
      "or",
      `or in a filter of ${collection.name} needs a list, as in or: [{ ... }, { ... }].`,
    );
  if (lines.some((one) => !Object.keys(one).length))
    return yield* refuse(
      collection,
      "or",
      `or in a filter of ${collection.name} has an empty line, and that would match everything.`,
      "Leave the line out, or say what it should match.",
    );
  // Without a line there is nothing that could match.
  const none: Condition = { text: "0", values: [] };
  const some = yield* Effect.forEach(lines, (one) => lineOf(collection, one, reader));
  return joined([whole, some.length ? joined(some, "OR") : none], "AND");
});

/** Even a count would give away a private value on a public entry. */
const checkFields = Effect.fnUntraced(function* (collection: Collection, names: readonly string[]) {
  if (!isForEverybody(collection) || !(yield* asksForThemselves)) return;
  for (const name of names) {
    const field = collection.fields.get(name)?.field;
    if (field && "private" in field && field.private)
      return yield* refuse(
        collection,
        name,
        `${collection.name}.${name} is private. A visitor can't filter by it.`,
      );
  }
});

export const filterFor = Effect.fnUntraced(function* (
  collection: Collection,
  where: Where,
  alias: string,
  restrict?: RecordAccess,
) {
  const tests = yield* Effect.fromResult(readWhere(collection, where));
  const call = yield* Call;
  const collections = yield* Collections.all;
  return filterOf(collection, tests, alias, (name, value, bind) =>
    referenceValue(collections, call, collection.fields.get(name)?.field, value, bind, restrict),
  );
});

/** Every part of a line must match. */
const lineOf = Effect.fnUntraced(function* (collection: Collection, line: Where, reader: Reader) {
  // A restricted list can compare an ID but cannot follow it into another collection.
  if (reader.restrict) return yield* filterFor(collection, line, "e", reader.restrict);
  const references = new Map(
    [...collection.fields.values()].flatMap((stored): [string, StoredField][] => {
      const name = stored.field.kind === "reference" && includedName(stored.name, stored.field);
      return name ? [[name, stored]] : [];
    }),
  );
  yield* checkFields(
    collection,
    Object.keys(line).map((name) => references.get(name)?.name ?? name),
  );
  const parts = yield* Effect.forEach(Object.entries(line), ([name, wanted]) => {
    if (name === "moderation" && collection.approved) {
      const text = inState(collection, wanted);
      return text === undefined
        ? refuse(
            collection,
            name,
            `moderation in a filter of ${collection.name} is "approved", "waiting" or "sent_back".`,
          )
        : Effect.succeed({ text, values: [] } satisfies Condition);
    }
    const reference = references.get(name);
    if (reference) return through(collection, reference, name, wanted, reader);
    return filterFor(collection, { [name]: wanted }, "e");
  });
  const all: Condition = { text: "1", values: [] };
  return parts.length ? joined(parts, "AND") : all;
});

/** Follows a reference to what the reader could read there. Of several, one has to match. */
const through = Effect.fnUntraced(function* (
  collection: Collection,
  { name, field }: StoredField,
  followed: string,
  wanted: Where[string],
  { collections, asked }: Reader,
) {
  const known = field.kind === "reference" ? collections.get(field.to) : undefined;
  const target = known && (yield* seenIn(known, asked));
  if (target && isOfShop(target.name))
    return yield* refuse(
      collection,
      name,
      `${collection.name}.${followed} is a product, and nothing filters by what is in one.`,
      `Filter by ${name}. site.shop.products finds products by their words or their category.`,
    );
  const line = Option.getOrUndefined(readLine(wanted));
  if (!target || !line || !Object.keys(line).length)
    return yield* refuse(
      collection,
      name,
      `${collection.name}.${followed} follows a reference, so its filter needs fields of ${target?.name ?? "what it points at"}.`,
      `Write ${followed}: { ... }, or filter by ${name}.`,
    );
  yield* checkFields(target, Object.keys(line));
  const reachable = yield* readableTo(target, "t", false, collection);
  const filter = yield* filterFor(target, line, "t");
  const found = `SELECT t.id FROM ${sourceFor(target, filter)} t
    WHERE ${visible(target, "t")} AND ${reachable.text} AND ${filter.text}`;
  const value = valueOf(collection, name, "e");
  return {
    text: holdsMany(field)
      ? `EXISTS (SELECT 1 FROM json_each(${value}) r WHERE r.value IN (${found}))`
      : `${value} IN (${found})`,
    values: [...reachable.values, ...filter.values],
  } satisfies Condition;
});
