import type { Fields } from "@repo/definition";
import { privateLeftOut, refuseProblems, type Stored } from "@repo/fields";
import { Database, Refusal, staffRefusal } from "@repo/module/runtime";
import { accessChanged } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";

import { columnsOf, readSaved, storedIn } from "../reading/rows.ts";
import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { ChangeOf, Target } from "./changes.ts";
import { targeted } from "./steps.ts";

/** What a record holds now, to compare it with what somebody sends. */
export const readStored = Effect.fnUntraced(function* (
  collection: Collection,
  target: Target,
  version?: string,
) {
  const { sql } = yield* Database;
  const { text, values } = targeted(target);
  const [row] = yield* readSaved(
    sql.unsafe(
      `SELECT ${columnsOf(collection, "e", true)} FROM ${identifier(collection.table)} e
        WHERE ${text}`,
      values,
    ),
  );
  if (version !== undefined) {
    if (!row)
      return yield* staffRefusal("not_found", forStaff.said("gone"), {
        collection: collection.name,
      });
    if (row.version !== version)
      return yield* staffRefusal("condition", forStaff.said("record.changed"), {
        collection: collection.name,
      });
  }
  return row ? storedIn(collection, row) : {};
});

/** Compare just before replacing whole values, after earlier changes in the same batch. */
export const checkReplacement = Effect.fnUntraced(function* (
  collection: Collection,
  target: Target,
  after: Stored,
  recheck?: ChangeOf<"update">["recheck"],
) {
  const fields = fieldsOf(collection.definition);
  const scope = collection.staffScope;
  const destination = scope && after[scope.key];
  if (!recheck && destination === undefined && !privateLeftOut(fields, after).length) return;
  const before = yield* readStored(collection, target);
  if (scope && destination !== undefined && before[scope.key] !== destination) {
    const { sql } = yield* Database;
    yield* accessChanged(sql);
  }
  if (recheck) yield* refuseProblems(collection.name, recheck(before));
  yield* refusePrivateLoss(collection, fields, before, after);
});

export const refusePrivateLoss = Effect.fnUntraced(function* (
  collection: Collection,
  fields: Fields,
  before: Stored,
  after: Stored,
) {
  const [lost] = privateLeftOut(fields, after, before);
  if (lost === undefined) return;
  const { path, canBeEmpty } = lost;
  const [group = path] = path.split(".");
  const draft = isContent(collection.definition);
  const orEmpty =
    draft || canBeEmpty ? `, or send ${path.split(".").at(-1)}: null to empty it` : "";
  return yield* new Refusal({
    code: "invalid",
    message: `${collection.name}.${path} is private. Replacing ${group} without it would erase its saved value.`,
    fix: `Read the ${draft ? "draft" : "record"} with withPrivate: true and send all of ${group}${orEmpty}.`,
    collection: collection.name,
    fields: [group],
  });
});
