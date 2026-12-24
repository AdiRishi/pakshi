import type { D1PreparedStatement } from "@cloudflare/workers-types";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface Access {
  has(userId: string, resource: string): Effect.Effect<boolean>;
  hasMany(userId: string, resources: readonly string[]): Effect.Effect<ReadonlySet<string>>;
  resources(userId: string): Effect.Effect<ReadonlySet<string>>;
}

export interface Purchase {
  readonly checkoutId: string;
  readonly customerId: string;
  readonly resources: readonly [string, ...string[]];
}

/** Access that a purchase opens for good. Each operation can repeat for the same checkout. */
export class Purchases extends Context.Service<
  Purchases,
  {
    readonly fulfil: (purchase: Purchase) => Effect.Effect<void, Error>;
    readonly refund: (purchase: Purchase) => Effect.Effect<void, Error>;
  }
>()("access/Purchases") {}

export interface MembershipPeriod {
  readonly agreementId: string;
  readonly checkoutId: string;
  readonly customerId: string;
  readonly startsAt: number;
  readonly endsAt: number;
}

/**
 * Place each statement immediately after the corresponding guarded write in
 * the same D1 batch. SQLite's changes() must report one accepted change.
 */
export interface MembershipGrants {
  grant(period: MembershipPeriod, resources: readonly string[]): D1PreparedStatement;
  refund(period: MembershipPeriod, refundedAt: number): D1PreparedStatement;
  cancel(agreementId: string, cancelledAt: number): D1PreparedStatement;
}
