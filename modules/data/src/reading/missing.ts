import { Call, Database, isOneOf, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Collections, findCollection } from "../schema/collections.ts";
import { isContent } from "../schema/layout.ts";
import type { Reference } from "../titles/references.ts";
import { linkedSelection } from "./scope.ts";

const readTargets = rowsOf(Schema.Struct({ id: Schema.String, readable: Schema.BooleanFromBit }));

/** A draft can outlive its target. Only an existing target can have a link that staff must preserve. */
export const findTargets = Effect.fnUntraced(function* (
  references: readonly Reference[],
  caller?: Call["Service"],
) {
  const { sql } = yield* Database;
  const collections = yield* Collections.all;
  const targets = new Map<string, "readable" | "hidden">();
  for (const [to, some] of Map.groupBy(references, (one) => one.to)) {
    const collection = collections.get(to);
    if (!collection) continue;
    const isAsked = isOneOf(
      sql,
      "id",
      some.map(({ id }) => id),
    );
    const access = caller ? linkedSelection(collection, "e", caller) : undefined;
    const allowed = access ? sql.unsafe(access.text, access.values) : sql`1`;
    const found = yield* readTargets(
      isContent(collection.definition)
        ? sql`SELECT id, 1 AS readable FROM pakshi_entries
            WHERE collection = ${to} AND deleted_at IS NULL AND ${isAsked}`
        : sql`SELECT id, CASE WHEN ${allowed} THEN 1 ELSE 0 END AS readable
            FROM ${sql(collection.table)} e WHERE deleted_at IS NULL AND ${isAsked}`,
    );
    for (const { id, readable } of found)
      targets.set(`${to}/${id}`, readable ? "readable" : "hidden");
  }
  return ({ to, id }: Reference) => targets.get(`${to}/${id}`) ?? "missing";
});

/** Imports check existence independently of staff assignments. */
export const findMissing = (references: readonly Reference[]) =>
  Effect.map(
    findTargets(references),
    (status) => (reference: Reference) => status(reference) === "missing",
  );

/** Somebody gives access to a record. If it isn't there, nobody would ever have it. */
export const refuseMissing = Effect.fnUntraced(function* ({
  collection,
  id,
}: {
  readonly collection: string;
  readonly id: string;
}) {
  const reference = { to: collection, id };
  const status = yield* findTargets([reference], yield* Call);
  if (status(reference) === "readable") return;
  return yield* new Refusal({
    code: "not_found",
    message: `There is nothing with the ID ${id} in ${collection}.`,
    collection,
  });
});

export const liveTargets = Effect.fnUntraced(function* ({
  directory,
  ids,
}: {
  readonly directory: string;
  readonly ids: readonly string[];
}) {
  const { sql } = yield* Database;
  const { table } = yield* findCollection(directory);
  const [missing] = yield* sql`SELECT 1 FROM json_each(${JSON.stringify(ids)}) asked
    WHERE NOT EXISTS (SELECT 1 FROM ${sql(table)} WHERE id = asked.value
      AND deleted_at IS NULL AND held_until IS NULL) LIMIT 1`;
  return !missing;
});
