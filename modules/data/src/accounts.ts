import type { Call } from "@repo/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import type { Row } from "./contract/index.ts";

/**
 * What this module asks about the people who sign in. The accounts module answers. It is here
 * because that module uses this one, to delete the records of an account.
 *
 * @effect-expect-leaking Call
 */
export class Accounts extends Context.Service<
  Accounts,
  {
    /** The ID of the account whose visitor is asking, or `null` if nobody signed in. */
    readonly current: Effect.Effect<string | null, SqlError, Call>;
    /** The accounts with these IDs, as `include: { account: true }` shows them. */
    readonly describe: (
      ids: readonly string[],
    ) => Effect.Effect<ReadonlyMap<string, Row>, SqlError, Call>;
  }
>()("@repo/data/Accounts") {}
