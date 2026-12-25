import type { Permission } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import type * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import type { Call } from "../calls/call.ts";
import type { Database } from "../database/database.ts";
import type { Words } from "../words.ts";
import type { AttentionItem } from "./item.ts";

/** Something for the people who can do something about it. */
export type Noticed = Omit<AttentionItem, "title" | "detail"> & {
  readonly needs: Permission;
  /** Words of Pakshi, or a name that somebody gave. */
  readonly title: Words | string;
  /** Missing if the title says everything. */
  readonly detail?: Words;
};

/** What a module knows that staff should see. Each finds a handful at most, and quickly. */
export type FindAttention<Services> = Effect.Effect<
  readonly Noticed[],
  SqlError,
  Services | Database | Call
>;

/** How a module explains a job of its own that failed, to somebody who doesn't write code. */
export interface FailedWork {
  /** Of whoever can do something about it. */
  readonly needs: Permission;
  /** What didn't happen, such as "Olga didn't get an email". */
  readonly title: Words;
  /** What they can do about it. If the job said why it failed, staff read that instead. */
  readonly advice?: Words;
}
export type ExplainJob = (name: string, payload: Json) => FailedWork;
