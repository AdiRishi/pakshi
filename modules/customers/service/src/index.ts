export * from "./people.js";

import type { SQL } from "drizzle-orm";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface Customer {
  readonly id: string;
  readonly userId: string | null;
}

/** The business records behind a site's accounts. */
export class Customers extends Context.Service<
  Customers,
  {
    /** Resolves or creates the customer for an account that the Runtime has verified. */
    readonly resolve: (userId: string) => Effect.Effect<string, Error>;
    readonly lookup: (userId: string) => Effect.Effect<string | null, Error>;
    /** The customers with these IDs, or behind these accounts. An account can be deleted by now. */
    readonly find: (
      which: { readonly ids: readonly string[] } | { readonly userIds: readonly string[] },
    ) => Effect.Effect<readonly Customer[], Error>;
    /** Selects the IDs of the customers behind the accounts that another query selects. */
    readonly behind: (accounts: SQL) => SQL;
  }
>()("customers/Customers") {}
