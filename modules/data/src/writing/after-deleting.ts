import type { Call } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

/**
 * What another module changes in the same batch when records are deleted, such as the bills that
 * nobody has to pay any more. Its statements find them with `isDeleted`.
 */
export const AfterDeleting = Context.Reference<
  Effect.Effect<readonly Statement<object>[], never, Call>
>("@repo/data/AfterDeleting", { defaultValue: () => Effect.succeed([]) });

/** A subquery with the `collection` and the `id` of everything that the batch deletes. */
export const deletedRecords =
  "(SELECT collection, id FROM pakshi_touched WHERE change = 'deleted')";
/** Whether the batch deletes the record that two columns name. */
export const isDeleted = (sql: SqlClient, collection: string, id: string) =>
  sql<object>`(${sql(collection)}, ${sql(id)}) IN ${sql.literal(deletedRecords)}`;

/** For something that has no end yet, in the place of the moment when it ended. */
export const stillGoing = Number.MAX_SAFE_INTEGER;

/**
 * Until when another module needed a record, as SQL that gives milliseconds since 1970: `stillGoing`
 * while somebody pays for it, and 0 if nobody ever did. `retain` counts from there, so that it never
 * ends what somebody pays for. `collection` and `id` are SQL too.
 */
export const NeededUntil = Context.Reference<(collection: string, id: string) => string>(
  "@repo/data/NeededUntil",
  { defaultValue: () => () => "0" },
);
