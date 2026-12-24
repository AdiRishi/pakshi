import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface PassPeriod {
  readonly checkoutId: string;
  /** A buyer can still pay for a checkout they opened before they stopped renewals. */
  readonly checkoutOpenedAt: number;
  readonly customerId: string;
  readonly plan: string;
  readonly resources: readonly string[];
  /** The first checkout ID of the pass. Absent for a new pass, which takes this checkout's ID. */
  readonly agreementId?: string;
  readonly startsAt: number;
  readonly endsAt: number;
}

/** A pass that a module sells, by the name that staff know it by. */
export interface SoldPlan {
  readonly plan: string;
  readonly title: string;
  readonly resources: readonly string[];
}

/** Passes that Payments sells. Each operation can repeat for the same checkout. */
export class Passes extends Context.Service<
  Passes,
  {
    /** When the next period of this pass begins, or null if this customer cannot extend it. */
    readonly renewalStart: (pass: {
      readonly agreementId: string;
      readonly customerId: string;
      readonly plan: string;
    }) => Effect.Effect<number | null, Error>;
    readonly fulfil: (period: PassPeriod) => Effect.Effect<void, Error>;
    readonly refund: (period: PassPeriod) => Effect.Effect<void, Error>;
    /** Says what the module sells, so that staff can give it. Call it while the module is built. */
    readonly sells: (plans: readonly SoldPlan[]) => void;
  }
>()("subscriptions/Passes") {}
