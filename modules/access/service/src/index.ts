import type { Statement } from "@pakshi/runtime";
import type { SQL } from "drizzle-orm";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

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
 * Access that lasts for a paid period. Each method returns a statement for the batch that changes
 * the agreement, placed after that change. The condition reads your own tables and must be true
 * only if the change is in place. Every statement can repeat.
 */
export class Memberships extends Context.Service<
  Memberships,
  {
    /** Opens the resources the first time a checkout is paid. `paid`: the period is saved. */
    readonly grant: (
      period: MembershipPeriod,
      resources: readonly string[],
      paid: SQL,
    ) => Statement;
    readonly refund: (period: MembershipPeriod, refundedAt: number, refunded: SQL) => Statement;
    /** Closes every period of the agreement, including those that have not started. */
    readonly cancel: (agreementId: string, cancelledAt: number, cancelled: SQL) => Statement;
  }
>()("access/Memberships") {}
