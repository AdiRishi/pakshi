import { ownerOf } from "@repo/definition/wire";
import { Files } from "@repo/files";
import { Database, Events, Refusal, type RuleBroken, log } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import type { DataInput, Row } from "../contract/index.ts";
import { notifyAbout } from "../forms/notify.ts";
import { present } from "../reading/present.ts";
import { columnsOf, type SavedRow } from "../reading/rows.ts";
import { orRefuse } from "../refusals.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { NewRecord } from "./changes.ts";
import { readChange } from "./read-change.ts";
import { divide } from "./saving.ts";
import { statementsFor } from "./statements.ts";
import { targeted } from "./steps.ts";

/** A change needs up to nine statements, and nobody else gets an answer while a batch runs. */
const mostAtOnce = 100;

/**
 * Saves all changes or none. What it returns was read in the same batch, so nothing can fail
 * between saving a record and telling the site about it. `also` has to happen with it.
 */
export const write = Effect.fnUntraced(function* (
  { changes }: DataInput<"data.write">,
  also: readonly Statement<object>[] = [],
) {
  if (changes.length > mostAtOnce)
    return yield* new Refusal({
      code: "too_many",
      message: `A batch can have ${mostAtOnce} changes, and this one has ${changes.length}.`,
      fix: "Split it into several batches.",
    });
  const { sql, batch } = yield* Database;
  const collections = yield* (yield* Collections).all;
  const ready = yield* Effect.forEach(changes, (change) =>
    Effect.flatMap(findCollection(change.collection), (collection) =>
      Effect.map(readChange(collection, change), (read) => ({ ...read, collection })),
    ),
  );

  const now = yield* Clock.currentTimeMillis;
  const statements = yield* statementsFor(
    collections,
    ready.map(({ change }) => change),
    now,
  );
  const events = yield* Effect.forEach(ready, ({ change, collection }) =>
    change.change === "create" && collection.definition.made === "form"
      ? submitted(collection, change.record, now)
      : Effect.succeed([]),
  );
  const results = ready.map(({ collection, saved }) => {
    if (!saved) return sql.unsafe<SavedRow>("SELECT 1 WHERE 0");
    const { text, values } = targeted(saved);
    return sql.unsafe<SavedRow>(
      `SELECT ${columnsOf(collection, "e", true)} FROM ${identifier(collection.table)} e
        WHERE ${text}`,
      values,
    );
  });

  const rows = yield* batch([
    ...statements,
    ...ready.flatMap(({ files }) => files),
    ...events.flat(),
    ...also,
    ...results,
  ]).pipe(Effect.catchTag("RuleBroken", explain));
  const found = rows.slice(rows.length - results.length);
  return yield* Effect.forEach(ready, ({ collection }, index) =>
    Effect.map(
      presentSaved(collection, readRows(found[index])),
      (all): Row | null => all[0] ?? null,
    ),
  );
});

const readRows = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Record(Schema.String, Schema.NullOr(Schema.Union([Schema.String, Schema.Finite]))),
  ),
);

/** The records are saved, so a picture that can't be looked up now is no reason to fail. */
const presentSaved = Effect.fnUntraced(function* (
  collection: Collection,
  rows: readonly SavedRow[],
) {
  const files = yield* Files;
  const all = present(collection, rows, { withPrivate: false, whole: true });
  return yield* all.pipe(
    Effect.retry({ times: 2 }),
    Effect.catchTag("SqlError", (error) =>
      log
        .warning("The files of a saved record could not be read", error)
        .pipe(
          Effect.andThen(all),
          Effect.provideService(Files, { ...files, describe: () => Effect.succeed(new Map()) }),
          Effect.orDie,
        ),
    ),
  );
});

/** Another record can only have the same ID if somebody sent the same batch twice. */
const explain = (broken: RuleBroken) =>
  broken.kind === "unique" && broken.rule.endsWith(".id")
    ? Effect.fail(
        new Refusal({
          code: "duplicate",
          message: "There is a record with this ID already, so this was saved before.",
          says: forStaff.said("savedBefore"),
          fields: ["id"],
        }),
      )
    : orRefuse(broken);

const submitted = Effect.fnUntraced(function* (
  collection: Collection,
  record: NewRecord,
  now: number,
) {
  const { columns, more } = divide(collection.fields.values(), record.values);
  const row: SavedRow = {
    ...Object.fromEntries(columns),
    id: record.id,
    version: record.version,
    created_at: now,
    updated_at: now,
    account_id: record.accountId,
    more: more ?? "{}",
  };
  const [shown] = yield* present(collection, [row], { withPrivate: true, whole: true });
  const { extension, name } = ownerOf(collection.name);
  const events = yield* (yield* Events).save(
    "form.submitted",
    { collection: name, record: shown ?? {} },
    extension,
  );
  return [...events, ...(yield* notifyAbout(collection, record.id))];
});
