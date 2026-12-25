import { Database, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Draft, findContent, findEntry, storeDraft, type EntryName } from "./draft.ts";

const Version = Schema.Struct({
  number: Schema.Int,
  languages: Schema.fromJsonString(Schema.Array(Schema.String)),
  published_at: Schema.Int,
  published_by: Schema.NullOr(Schema.String),
});

/** Each time that the entry was published, the newest first. */
export const listVersions = Effect.fn("data.listVersions")(function* (name: EntryName) {
  const { sql } = yield* Database;
  yield* findEntry(name);
  return yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Version,
    execute: () => sql`SELECT number, languages, published_at, published_by FROM pakshi_versions
      WHERE collection = ${name.collection} AND entry = ${name.id} ORDER BY number DESC`,
  })().pipe(Effect.catchTag("SchemaError", Effect.die));
});

/** Makes the draft what it was in a version. Visitors see it once staff publish it. */
export const restoreVersion = Effect.fn("data.restoreVersion")(function* (
  input: EntryName & { readonly number: number; readonly revision: string },
) {
  const { sql } = yield* Database;
  const collection = yield* findContent(input.collection);
  const [version] = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ draft: Schema.fromJsonString(Draft) }),
    execute: () => sql`SELECT draft FROM pakshi_versions
      WHERE collection = ${input.collection} AND entry = ${input.id} AND number = ${input.number}`,
  })().pipe(Effect.catchTag("SchemaError", Effect.die));
  if (!version)
    return yield* new Refusal({
      code: "not_found",
      message: `This entry has no version ${input.number}.`,
      collection: input.collection,
    });
  const { live } = yield* findEntry(input);
  return yield* storeDraft(collection, input.id, version.draft, input.revision, live);
});
