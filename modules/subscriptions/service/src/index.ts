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
  }
>()("subscriptions/Passes") {}
