import type { Call, Refusal } from "@repo/module/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

/**
 * Who is signed in, for the `Call` that runs.
 *
 * @effect-expect-leaking Call
 */
export class CurrentAccount extends Context.Service<
  CurrentAccount,
  {
    /** The ID of the account, or `null`. In a job nobody is signed in. */
    readonly id: Effect.Effect<string | null, SqlError, Call>;
    /** The same, or the refusal `signed_out`, which sends the visitor to the sign-in page. */
    readonly require: Effect.Effect<string, Refusal | SqlError, Call>;
    /**
     * A query for the ID, for `WHERE account_id = (${query})`, so that asking who it is costs no
     * query of its own. It finds nothing if nobody is signed in.
     */
    readonly query: Effect.Effect<Statement<object>, never, Call>;
    /** The option that they have in this `field.select` of the site, or `null`. */
    readonly chosenIn: (field: string) => Effect.Effect<string | null, SqlError, Call>;
  }
>()("@repo/accounts/CurrentAccount") {}
