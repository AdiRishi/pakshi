import type { Values } from "@repo/fields";
import { type Call, type Events, type Modules, Refusal } from "@repo/module/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import type { Person } from "./contract/index.ts";
import { forStaff } from "./texts/staff/index.ts";

export const accountGone = (id: string) =>
  new Refusal({
    code: "not_found",
    message: `There is no account ${id}.`,
    says: forStaff.said("accountGone"),
  });

/** The people whom the site knows, for other modules. Not everybody has an account. */
export class Accounts extends Context.Service<
  Accounts,
  {
    /** The people with these IDs, as the site sees them. Whoever is gone is left out. */
    readonly describe: (
      ids: readonly string[],
      purpose?: "event",
    ) => Effect.Effect<ReadonlyMap<string, Person>, SqlError, Call>;
    /**
     * What to call these people in an answer to Studio: a name, or an address or a phone number for
     * staff who may look people up. Somebody who has nothing that they may read is left out.
     */
    readonly titles: (
      ids: readonly string[],
    ) => Effect.Effect<ReadonlyMap<string, string>, SqlError, Call>;
    /**
     * Whose address this is, or `null`. Staff can have written it down, so ask for `proven` before
     * somebody gets something because of their address.
     */
    readonly findByEmail: (
      email: string,
      options?: { readonly proven: boolean },
    ) => Effect.Effect<string | null, SqlError>;
    /** Whether they can sign in here. Only app users can sign in without an address. */
    readonly canSignIn: (id: string) => Effect.Effect<boolean, SqlError, Call>;
    /**
     * Saves somebody from the file of an import, with their address, and gives their ID. Whoever has it,
     * or alone had it before, gets only what is missing, and so does `known`, the ID of whom an
     * earlier import made of the same row. Somebody new has no account yet, so nobody hears of them.
     */
    readonly bringIn: (
      person: Values,
      known?: string | null,
    ) => Effect.Effect<string, Refusal | SqlError, Call | Events | Modules>;
    /** How many have an address and can't sign in before somebody invites them. */
    readonly countUninvited: Effect.Effect<number, SqlError, Call>;
    /** A query that finds a row while this person exists, for a `guard` or `WHERE EXISTS`. */
    readonly exists: (id: string) => Statement<object>;
    /** Another one after each change of what staff see of them, or `null` if they are gone. */
    readonly versionOf: (id: string) => Effect.Effect<string | null, SqlError>;
  }
>()("@repo/accounts/Accounts") {}
