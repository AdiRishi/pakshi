import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** The business records behind a site's accounts. */
export class Customers extends Context.Service<
  Customers,
  {
    /** Resolves or creates the customer for an account that the Runtime has verified. */
    readonly resolve: (userId: string) => Effect.Effect<string, Error>;
    readonly lookup: (userId: string) => Effect.Effect<string | null, Error>;
    readonly userId: (customerId: string) => Effect.Effect<string | null, Error>;
  }
>()("customers/Customers") {}
