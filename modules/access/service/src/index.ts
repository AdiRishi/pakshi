import type { Statement } from "@pakshi/runtime";
import type { SQL } from "drizzle-orm";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface Purchase {
  readonly checkoutId: string;
  readonly customerId: string;
  readonly resources: readonly [string, ...string[]];
}

/** Something that access can open, by the name that staff know it by. */
export interface NamedResource {
  readonly resource: string;
  readonly title: string;
}

/** Access that a purchase opens for good. Each operation can repeat for the same checkout. */
export class Purchases extends Context.Service<
  Purchases,
  {
    readonly fulfil: (purchase: Purchase) => Effect.Effect<void, Error>;
    readonly refund: (purchase: Purchase) => Effect.Effect<void, Error>;
    /**
     * Names what the module sells or asks about, so that staff can choose it when they give
     * access. Call it while the module is built, once for each kind of thing.
     */
    readonly names: (resources: Effect.Effect<readonly NamedResource[], Error>) => void;
  }
>()("access/Purchases") {}

/** What a customer can open now, for a module that treats some customers differently. */
export class Openings extends Context.Service<
  Openings,
  {
    /** Which of these the customer can open, whether they bought it, have a pass or were given it. */
    readonly open: (
      customerId: string,
      resources: readonly string[],
    ) => Effect.Effect<ReadonlySet<string>, Error>;
  }
>()("access/Openings") {}

export interface MembershipPeriod {
  readonly agreementId: string;
  readonly checkoutId: string;
  readonly customerId: string;
  readonly startsAt: number;
  readonly endsAt: number;
  /** The member of staff who gave the period, and what they wrote about it. */
  readonly givenBy?: string | undefined;
  readonly note?: string | undefined;
}

/**
 * Access that lasts for a period of a pass. Each method returns a statement for the batch that
 * changes the agreement, placed after that change. The condition reads your own tables and must be
 * true only if the change is in place. Every statement can repeat.
 */
export class Memberships extends Context.Service<
  Memberships,
  {
    /** Opens the resources the first time a period is saved. */
    readonly grant: (
      period: MembershipPeriod,
      resources: readonly string[],
      saved: SQL,
    ) => Statement;
    /** Ends one period, or every period of the pass that is not over. */
    readonly end: (
      pass: Pick<MembershipPeriod, "agreementId" | "customerId"> & {
        readonly checkoutId?: string;
      },
      ended: { readonly at: number; readonly by?: string },
      changed: SQL,
    ) => Statement;
  }
>()("access/Memberships") {}
