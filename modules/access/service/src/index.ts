import type { D1PreparedStatement } from "@cloudflare/workers-types";
import type * as Effect from "effect/Effect";

export interface Access {
  has(userId: string, resource: string): Effect.Effect<boolean>;
  hasMany(userId: string, resources: readonly string[]): Effect.Effect<ReadonlySet<string>>;
  resources(userId: string): Effect.Effect<ReadonlySet<string>>;
}

export interface Purchase {
  readonly checkoutId: string;
  readonly customerId: string;
  readonly resource: string;
}

export interface PurchaseBundle extends Omit<Purchase, "resource"> {
  readonly resources: readonly [string, ...string[]];
}

export interface PurchaseGrants {
  fulfil(purchase: Purchase | PurchaseBundle): Effect.Effect<void, string>;
  refund(purchase: Purchase | PurchaseBundle): Effect.Effect<void, string>;
}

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
