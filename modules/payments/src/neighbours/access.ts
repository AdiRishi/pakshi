import type { Call, Refusal } from "@repo/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import type { Opens } from "../rules/opens.ts";

export type Ending = "refunded" | "not_renewed" | "payment_failed" | "removed" | "expired";
export interface Reason {
  readonly accountId: string;
  readonly kind: "payment" | "subscription";
  readonly id: string;
}
export interface Period {
  readonly until: Date | null;
  readonly closesAt?: Date;
  readonly closesAs?: Ending;
}
type Statements<E> = Effect.Effect<readonly Statement<object>[], E, Call>;

/** What accounts may open. `modules/access` replaces this. */
export class Access extends Context.Service<
  Access,
  {
    readonly give: (reason: Reason, opens: Opens, period: Period) => Statements<Refusal>;
    readonly change: (reason: Reason, period: Period) => Statements<never>;
    readonly end: (reason: Reason, because: Ending) => Statements<never>;
    /** What an account may open for good, without any plan. */
    readonly owned: (accountId: string) => Effect.Effect<Opens, SqlError, Call>;
  }
>()("@repo/payments/Access") {}
