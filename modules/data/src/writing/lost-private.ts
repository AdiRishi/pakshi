import { privateLeftOut } from "@repo/fields";
import { Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Row } from "../contract/index.ts";
import { columnsOf, readSaved, storedIn } from "../reading/rows.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import type { Target } from "./changes.ts";
import { targeted } from "./steps.ts";

/** What a record holds now, to compare it with what somebody sends. */
export const readStored = Effect.fnUntraced(function* (collection: Collection, target: Target) {
  const { sql } = yield* Database;
  const { text, values } = targeted(target);
  const [row] = yield* readSaved(
    sql.unsafe(
      `SELECT ${columnsOf(collection, "e", true)} FROM ${identifier(collection.table)} e
        WHERE ${text}`,
      values,
    ),
  );
  return row ? storedIn(collection, row) : {};
});

/**
 * A group and an item of a list change as a whole, and nobody should lose a private value in it without knowing. It looks
 * at the record right before the change, because another one of the same batch can have written it.
 */
export const refuseLostPrivate = Effect.fnUntraced(function* (
  collection: Collection,
  target: Target,
  given: Row,
) {
  const fields = fieldsOf(collection.definition);
  if (!privateLeftOut(fields, given).length) return;
  const [lost] = privateLeftOut(fields, given, yield* readStored(collection, target));
  if (lost === undefined) return;
  const { path, canBeEmpty } = lost;
  const [group = path] = path.split(".");
  const orEmpty = canBeEmpty ? `, or send ${path.split(".").at(-1)}: null to empty it` : "";
  return yield* new Refusal({
    code: "invalid",
    message: `${collection.name}.${path} is private and has a value, and this write leaves it out. A group and an item of a list change as a whole.`,
    fix: `Read the record with withPrivate: true and send all of ${group}${orEmpty}.`,
    collection: collection.name,
    fields: [group],
  });
});
