import type { Permission } from "@repo/definition";
import { PermissionSchema, SaidSchema } from "@repo/definition/schema";
import type { Said } from "@repo/definition/texts";
import type { Json } from "@repo/definition/wire";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

import type { Call } from "../calls/call.ts";
import type { Database } from "../database/database.ts";
import type { AttentionItem, WaitingItem } from "./item.ts";

/** Something for the people who can do something about it. */
export type Noticed = Omit<AttentionItem, "title" | "detail"> & {
  readonly needs: Permission;
  /** Only for results selected under the member's assignments in this directory. */
  readonly directory?: string;
  /**
   * For a problem, what kind it is, such as "payments.taken_back". Staff hear of each kind once a day at
   * most. Without it, all problems of the module are one kind.
   */
  readonly kind?: string;
  /** A text of Pakshi, or a name that somebody gave. */
  readonly title: Said;
  /** Missing if the title says everything. */
  readonly detail?: Said;
};

/** What a module knows that staff should see. Each finds a handful at most, and quickly. */
export type FindAttention<Services> = Effect.Effect<
  readonly Noticed[],
  SqlError,
  Services | Database | Call
>;

/** What waits for whoever has `needs`, with how much of it. */
export type Waiting = Omit<WaitingItem, "title" | "detail"> &
  Pick<Noticed, "needs" | "directory" | "title" | "detail"> & {
    /** The module's own `attention` names each of them, so Home doesn't count them as well. */
    readonly isNamed?: true;
  };

/**
 * What waits in a module, for whoever asks. Studio asks it every minute for the numbers in its menu,
 * so it only counts, to `mostCounted` at most, and only what `mayDo` lets this person do something
 * about.
 */
export type FindWaiting<Services> = Effect.Effect<
  readonly Waiting[],
  SqlError,
  Services | Database | Call
>;
export const mostCounted = 100;

/** How a module explains a job of its own that failed, to somebody who doesn't write code. */
export const FailedWork = Schema.Struct({
  /** Of whoever can do something about it. */
  needs: PermissionSchema,
  /** What didn't happen, such as "Olga didn't get an email". */
  title: SaidSchema,
  /** What they can do about it. If the job said why it failed, staff read that instead. */
  advice: Schema.optionalKey(SaidSchema),
  /** Staff only see it in Studio, and get no email about it. */
  isQuiet: Schema.optional(Schema.Literal(true)),
});
export type FailedWork = typeof FailedWork.Type;
export type ExplainJob = (name: string, payload: Json) => FailedWork;
