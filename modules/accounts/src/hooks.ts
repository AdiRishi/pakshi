import type { Call, Refusal, RuleBroken } from "@repo/module/runtime";
import type { Html, Visit } from "@repo/pages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

type Statements = Effect.Effect<readonly Statement<object>[], SqlError, Call>;

/** Three things that this module asks of all others. The Worker that joins them provides them. */

/** Gives to an account what the same browser had before anybody signed in, such as a cart. */
export class GuestMoves extends Context.Service<
  GuestMoves,
  {
    /**
     * For the batch that signs somebody in. It runs again each time, so it must allow that. A new
     * account isn't in the database yet, so its address comes along.
     */
    readonly move: (
      guest: string,
      account: { readonly id: string; readonly email: string },
    ) => Statements;
  }
>()("@repo/accounts/GuestMoves") {}

/** What other modules delete or change when an account goes. */
export class AccountDeletion extends Context.Service<
  AccountDeletion,
  {
    /** For the batch that deletes it. Its row is still there while these run. */
    readonly prepare: (accountId: string) => Statements;
    /** Why one of its statements stopped the batch. */
    readonly orRefuse: (broken: RuleBroken) => Effect.Effect<never, Refusal>;
  }
>()("@repo/accounts/AccountDeletion") {}

/** What other modules show on the account page, such as payments and subscriptions. */
export class AccountSections extends Context.Service<
  AccountSections,
  {
    /** Each one is a `<section>` with a heading, and none if there is nothing to list. */
    readonly show: (accountId: string, visit: Visit) => Effect.Effect<readonly Html[], never, Call>;
  }
>()("@repo/accounts/AccountSections") {}
