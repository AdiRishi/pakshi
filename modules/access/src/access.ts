import type { Call, Refusal } from "@repo/module/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import type { Opens } from "./contract/index.ts";

/** Why access ended, as the site's handler of `access.ended` hears it. */
export type Ending = "refunded" | "not_renewed" | "payment_failed" | "removed" | "expired";

/** What somebody paid for. An account can have several reasons to open the same thing. */
export interface Reason {
  readonly accountId: string;
  readonly kind: "payment" | "subscription";
  /** The ID of the payment or the subscription. */
  readonly id: string;
}

export interface Period {
  /** The end of what is paid for, which the site sees. `null` is for good. */
  readonly until: Date | null;
  /** When it closes, if that is later, such as while a card that failed is tried again. */
  readonly closesAt?: Date;
  /** What the site hears if this time runs out. Without it, "expired". */
  readonly closesAs?: Ending;
}

type Statements<E> = Effect.Effect<readonly Statement<object>[], E, Call>;

/**
 * What accounts may open, for the batches of other modules. An account may open what any of its
 * reasons opens. The site hears of a change once the batch is saved, and only if that answer changed.
 *
 * @effect-expect-leaking Call
 */
export class Access extends Context.Service<
  Access,
  {
    /**
     * Opens something for a reason. Repeating it changes nothing, also after the reason has ended,
     * and it does nothing for an account that was deleted, so that money can still be recorded.
     */
    readonly give: (reason: Reason, opens: Opens, period: Period) => Statements<Refusal>;
    /** Changes how long everything of this reason stays open, for example after a renewal. */
    readonly change: (reason: Reason, period: Period) => Statements<never>;
    /** Ends a reason now, for good. */
    readonly end: (reason: Reason, because: Ending) => Statements<never>;
    /** What an account may open for good, so that nobody sells it to them again. */
    readonly forGood: (accountId: string) => Effect.Effect<Opens, SqlError>;
    /** Forgets an account, for the batch that deletes it. The site hears nothing. */
    readonly forget: (accountId: string) => readonly Statement<object>[];
  }
>()("@repo/access/Access") {}
