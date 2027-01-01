import { PermissionSchema, SaidSchema } from "@repo/definition/schema";
import type { Json } from "@repo/definition/wire";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

import type { Call } from "../calls/call.ts";
import type { Database } from "../database/database.ts";
import { AttentionItem, WaitingItem } from "./item.ts";

const forStaff = {
  needs: PermissionSchema,
  /** Only for results selected under the member's assignments in this directory. These stay in Studio. */
  directory: Schema.optional(Schema.String),
  /** A text of Pakshi, or a name that somebody gave. */
  title: SaidSchema,
  /** Missing if the title says everything. */
  detail: Schema.optionalKey(SaidSchema),
};

// Only the kernel can attach controls to retry or dismiss a failed job.
const { failedJobs: _, ...item } = AttentionItem.fields;

/** Something for the people who can do something about it. */
export const Noticed = Schema.Struct({
  ...item,
  ...forStaff,
  /** Staff hear of each kind of problem at most once a day. Without it, all problems of the module are one kind. */
  kind: Schema.optional(Schema.String),
});
export type Noticed = typeof Noticed.Type;

/** What a module knows that staff should see. Each finds a handful at most, and quickly. */
export type FindAttention<Services> = Effect.Effect<
  readonly Noticed[],
  SqlError,
  Services | Database | Call
>;

/** What waits for whoever has `needs`, with how much of it. */
export const Waiting = Schema.Struct({
  ...WaitingItem.fields,
  ...forStaff,
  /** The module's own `attention` names each of them, so Home doesn't count them as well. */
  isNamed: Schema.optionalKey(Schema.Literal(true)),
});
export type Waiting = typeof Waiting.Type;

/**
 * What waits in a module, for whoever asks. Studio asks it every minute for the numbers in its menu,
 * so it only counts, to `mostCounted` at most, and only what `mayWork` lets this person do something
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
