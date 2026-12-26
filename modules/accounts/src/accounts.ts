import type { Call } from "@repo/module/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import type { Account } from "./contract/index.ts";

/** The people who signed in on the website, for other modules. */
export class Accounts extends Context.Service<
  Accounts,
  {
    /** The accounts with these IDs, as the site sees them. One that is gone is left out. */
    readonly describe: (
      ids: readonly string[],
    ) => Effect.Effect<ReadonlyMap<string, Account>, SqlError, Call>;
    /**
     * What to call these people in an answer to Studio: a name, or an address or a phone number for
     * staff who may look people up. Somebody who has nothing that they may read is left out.
     */
    readonly titles: (
      ids: readonly string[],
    ) => Effect.Effect<ReadonlyMap<string, string>, SqlError, Call>;
    /** Whose address this is, or `null` if nobody signed in with it. */
    readonly findByEmail: (email: string) => Effect.Effect<string | null, SqlError>;
    /** A query that finds a row while this account exists, for a `guard` or `WHERE EXISTS`. */
    readonly exists: (id: string) => Statement<object>;
  }
>()("@repo/accounts/Accounts") {}
