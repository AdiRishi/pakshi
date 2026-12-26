import { ownerOf } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { Database } from "../database/database.ts";

interface Gone {
  /** Selects the addresses of whoever is erased. */
  readonly addresses: Statement<object>;
  /** The records that are erased. `ids` selects them. */
  readonly records?: { readonly collection: string; readonly ids: Statement<object> };
}

/**
 * Takes away what a job that failed keeps of somebody: an email to them, or their form that the site's
 * code couldn't handle. One that nobody tries any more goes. The queue still has the others for some
 * hours, and staff no longer see what they were about.
 */
export const forgetFailures = Effect.fnUntraced(function* ({ addresses, records }: Gone) {
  const { sql } = yield* Database;
  const has = (test: Statement<object>) =>
    sql`EXISTS (SELECT 1 FROM json_tree(pakshi_jobs_failed.payload) kept WHERE ${test})`;
  const isTheirs = has(sql`lower(kept.atom) IN (${addresses})`);
  // An event of an extension has the name that the extension gave its collection.
  const isOfRecord = records
    ? sql`${has(sql`kept.atom IN (${records.collection}, ${ownerOf(records.collection).name})`)}
        AND ${has(sql`kept.atom IN (${records.ids})`)}`
    : sql`0`;
  const isGone = sql`(${isTheirs} OR (${isOfRecord}))`;
  return [
    sql<object>`DELETE FROM pakshi_jobs_failed WHERE status = 'failed' AND ${isGone}`,
    sql<object>`UPDATE pakshi_jobs_failed SET payload = '{}', error = '', says = NULL,
      can_run_again = 0, is_forgotten = 1 WHERE ${isGone}`,
  ];
});
