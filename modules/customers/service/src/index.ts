import type * as Effect from "effect/Effect";

export interface Customers {
  /** Resolve or create the customer for an account verified by the Runtime. */
  resolve(userId: string): Effect.Effect<string>;
  lookup(userId: string): Effect.Effect<string | null>;
  userId(customerId: string): Effect.Effect<string | null>;
}
