import type { Call } from "@repo/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { EntryName } from "./publishing/draft.ts";

type Statements = Effect.Effect<readonly Statement<object>[], never, Call>;

/**
 * What another module saves together with a change of what visitors can read. The search module
 * answers. It is here because that module reads the entries through this one.
 */
export const PublishedChanges = Context.Reference<{
  /** An entry was published or taken off the site, in one language or in all. */
  readonly changed: (entry: EntryName) => Statements;
  /** Entries of these collections were deleted, and what pointed at them went with them. */
  readonly deleted: (collections: readonly string[]) => Statements;
}>("@repo/data/PublishedChanges", {
  defaultValue: () => ({ changed: () => Effect.succeed([]), deleted: () => Effect.succeed([]) }),
});
