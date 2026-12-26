import type { Where } from "@repo/definition";
import { includedName } from "@repo/definition/check";
import { holdsMany, type Scalar } from "@repo/fields";
import { Refusal } from "@repo/module/runtime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { filterOf, valueOf } from "../conditions/sql.ts";
import { readWhere } from "../conditions/tests.ts";
import type { SiteCollections } from "../schema/collections.ts";
import { isContent, type Collection, type StoredField } from "../schema/layout.ts";
import { literal } from "../schema/text.ts";
import { visible } from "./rows.ts";
import type { Condition } from "./scope.ts";

interface Reader {
  readonly collections: SiteCollections;
  /** What a reference points at is found as it is published in this one. */
  readonly language: string;
}

const readLines = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const readLine = Schema.decodeUnknownOption(Schema.JsonObject);

const joined = (conditions: readonly Condition[], how: "AND" | "OR"): Condition => ({
  text: conditions.map(({ text }) => `(${text})`).join(` ${how} `),
  values: conditions.flatMap(({ values }): readonly Scalar[] => values),
});

/**
 * What a read of the site wants. Beside the fields of the collection, it can follow a reference, as
 * in `{ teacher: { city: "Leeds" } }`, and one line of several can be enough.
 */
export function readFilter(
  collection: Collection,
  where: Where,
  reader: Reader,
): Result.Result<Condition, Refusal> {
  const { or, ...line } = where;
  const whole = lineOf(collection, line, reader);
  if (or === undefined) return whole;
  const lines = Option.getOrUndefined(readLines(or));
  if (!lines)
    return Result.fail(
      new Refusal({
        code: "invalid",
        message: `or in a filter of ${collection.name} needs a list, as in or: [{ ... }, { ... }].`,
        collection: collection.name,
        fields: ["or"],
      }),
    );
  if (lines.some((one) => !Object.keys(one).length))
    return Result.fail(
      new Refusal({
        code: "invalid",
        message: `or in a filter of ${collection.name} has an empty line, and that would match everything.`,
        fix: "Leave the line out, or say what it should match.",
        collection: collection.name,
        fields: ["or"],
      }),
    );
  // Without a line there is nothing that could match.
  const none: Condition = { text: "0", values: [] };
  return Result.map(
    Result.all([whole, ...lines.map((one) => lineOf(collection, one, reader))]),
    ([every, ...some]) => joined([every, some.length ? joined(some, "OR") : none], "AND"),
  );
}

/** Every part of a line must match. */
function lineOf(
  collection: Collection,
  line: Where,
  reader: Reader,
): Result.Result<Condition, Refusal> {
  const references = new Map(
    [...collection.fields.values()].flatMap((stored): [string, StoredField][] => {
      const name = stored.field.kind === "reference" && includedName(stored.name, stored.field);
      return name ? [[name, stored]] : [];
    }),
  );
  const parts = Object.entries(line).map(([name, wanted]) => {
    const reference = references.get(name);
    return reference
      ? through(collection, reference, name, wanted, reader)
      : Result.map(readWhere(collection, { [name]: wanted }), (tests) =>
          filterOf(collection, tests, "e"),
        );
  });
  return Result.map(Result.all(parts), (all) =>
    all.length ? joined(all, "AND") : { text: "1", values: [] },
  );
}

/** Follows a reference to what the reader could read there. Of several, one has to match. */
function through(
  collection: Collection,
  { name, field }: StoredField,
  followed: string,
  wanted: Where[string],
  { collections, language }: Reader,
): Result.Result<Condition, Refusal> {
  const target = field.kind === "reference" ? collections.get(field.to) : undefined;
  const line = Option.getOrUndefined(readLine(wanted));
  if (!target || !line || !Object.keys(line).length)
    return Result.fail(
      new Refusal({
        code: "invalid",
        message: `${collection.name}.${followed} follows a reference, so its filter needs fields of ${target?.name ?? "what it points at"}.`,
        fix: `Write ${followed}: { ... }, or filter by ${name}.`,
        collection: collection.name,
        fields: [name],
      }),
    );
  const inLanguage = isContent(target.definition) ? `t.language = ${literal(language)}` : "1";
  return Result.map(readWhere(target, line), (tests) => {
    const { text, values } = filterOf(target, tests, "t");
    const found = `SELECT t.id FROM ${target.source} t
      WHERE ${visible(target, "t")} AND ${inLanguage} AND ${text}`;
    const value = valueOf(collection, name, "e");
    return {
      text: holdsMany(field)
        ? `EXISTS (SELECT 1 FROM json_each(${value}) r WHERE r.value IN (${found}))`
        : `${value} IN (${found})`,
      values,
    };
  });
}
