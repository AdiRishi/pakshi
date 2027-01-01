import { ownerOf } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { Database } from "../database/database.ts";

type Gone = {
  /** Selects the addresses of whoever is erased. */
  readonly addresses: Statement<object>;
} & (
  | { readonly accountId: string }
  | { readonly collection: string | null; readonly ids: Statement<object> }
);

/**
 * Takes away what a job that failed keeps of somebody: an email to them, or their form that the site's
 * code couldn't handle. Cancel pending deliveries too, including the encrypted copy of a secret email.
 * A message about them that another service hasn't taken loses what was in it, and isn't sent any more.
 */
export const forgetFailures = Effect.fnUntraced(function* (gone: Gone) {
  const { sql } = yield* Database;
  const { addresses } = gone;
  const erased = "ids" in gone ? sql`EXISTS (${gone.ids})` : sql`1`;
  const isAbout = (json: Statement<object>) => {
    const has = (test: Statement<object>) =>
      sql`EXISTS (SELECT 1 FROM json_tree(${json}) kept WHERE ${test})`;
    const isTheirs = has(sql`lower(kept.atom) IN (${addresses})`);
    // An event of an extension has the name that the extension gave its collection.
    const isOfRecord =
      "collection" in gone && gone.collection !== null
        ? sql`${has(sql`kept.atom IN (${gone.collection}, ${ownerOf(gone.collection).name})`)}
          AND ${has(sql`kept.atom IN (${gone.ids})`)}`
        : sql`0`;
    const namesAccount = "accountId" in gone ? has(sql`kept.atom = ${gone.accountId}`) : sql`0`;
    return { isOfRecord, isGone: sql`(${isTheirs} OR (${isOfRecord}) OR ${namesAccount})` };
  };
  const waiting = isAbout(sql`pakshi_jobs.payload`);
  const { isGone } = isAbout(sql`pakshi_jobs_failed.payload`);
  // An address in somebody else's record can be a second contact. Don't cancel that person's mail.
  const pending =
    "accountId" in gone
      ? waiting.isGone
      : sql`(${waiting.isOfRecord}) OR id IN
    (SELECT id FROM pakshi_jobs_failed WHERE status = 'retrying' AND ${isGone})`;
  return [
    sql<object>`DELETE FROM pakshi_jobs WHERE name IN
      ('email.deliver', 'accounts.late_code', 'site.run', 'data.notify', 'data.reply') AND (${pending})`,
    sql<object>`DELETE FROM pakshi_jobs_failed WHERE status <> 'retrying' AND ${isGone}`,
    sql<object>`UPDATE pakshi_jobs_failed SET payload = '{}', error = '', says = NULL,
      can_run_again = 0, is_forgotten = 1, status = 'failed' WHERE ${isGone}`,
    // A service can name them in its answer to a message that says nothing of them.
    sql<object>`UPDATE pakshi_outgoing SET answer = NULL WHERE answer IS NOT NULL AND ${erased}`,
    sql<object>`UPDATE pakshi_outgoing SET data = NULL, state = 'dropped'
      WHERE data IS NOT NULL AND ${isAbout(sql`pakshi_outgoing.data`).isGone}`,
  ];
});
