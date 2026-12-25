import type { Call } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

/**
 * What another module changes in the same batch when records are deleted, such as the bills that
 * nobody has to pay any more. Its statements find them with `deletedRecords`.
 */
export const AfterDeleting = Context.Reference<
  Effect.Effect<readonly Statement<object>[], never, Call>
>("@repo/data/AfterDeleting", { defaultValue: () => Effect.succeed([]) });

/** A subquery with the `collection` and the `id` of everything that the batch deletes. */
export const deletedRecords =
  "(SELECT collection, id FROM pakshi_touched WHERE change = 'deleted')";
