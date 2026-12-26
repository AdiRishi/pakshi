import { job } from "@repo/module/contract";
import { Database, defineModule, doing } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { activity } from "./contract.ts";
import { listActivity, peopleInActivity } from "./list.ts";

/** Long enough to compare with the same weeks of the year before. */
const keeps = 400 * 86_400_000;

const forgetJob = job("activity.forget", {});
const forgetOld = Effect.gen(function* () {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM pakshi_activity WHERE at < ${(yield* Clock.currentTimeMillis) - keeps}`;
});

/** Who did what. `withLine` in `@repo/module` writes it, around each operation that staff ask for. */
export const activityModule = defineModule(activity, {
  migrations: [
    [
      /* "number" is the order in which it happened, also within one millisecond. "did" names the
         sentence about it, and "by_button" the button whose code did it. "needs" is
         a list of what somebody must have to read the name and the changes. "is_gone" is for what
         took the thing away for good. "address" is that of somebody who got an email, so that an
         erase of it finds the line, and "from_id" the record on which they pressed a button for
         that. */
      `CREATE TABLE pakshi_activity (
        number INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, staff_id TEXT, staff_name TEXT,
        operation TEXT NOT NULL, did TEXT NOT NULL, note TEXT, by_button TEXT,
        kind TEXT, collection TEXT, thing_id TEXT,
        thing_name TEXT, needs TEXT, account_id TEXT, address TEXT,
        from_collection TEXT, from_id TEXT, changes TEXT NOT NULL,
        has_failed INTEGER NOT NULL, is_gone INTEGER NOT NULL DEFAULT 0, together TEXT) STRICT`,
      `CREATE INDEX pakshi_activity_at ON pakshi_activity (at)`,
      `CREATE INDEX pakshi_activity_by ON pakshi_activity (staff_id, number)`,
      `CREATE INDEX pakshi_activity_about ON pakshi_activity (kind, collection, thing_id, number)`,
      `CREATE INDEX pakshi_activity_together ON pakshi_activity (together, number)
        WHERE together IS NOT NULL`,
      `CREATE INDEX pakshi_activity_account ON pakshi_activity (account_id)
        WHERE account_id IS NOT NULL`,
      `CREATE INDEX pakshi_activity_address ON pakshi_activity (address) WHERE address IS NOT NULL`,
      `CREATE INDEX pakshi_activity_from ON pakshi_activity (from_id) WHERE from_id IS NOT NULL`,

      /* What somebody does to many at once, for a day. The items are those that they chose, in the
         order of the list, each with the version that it had then. */
      `CREATE TABLE pakshi_work (
        id TEXT PRIMARY KEY, staff_id TEXT NOT NULL, operation TEXT NOT NULL, input TEXT NOT NULL,
        began_at INTEGER NOT NULL, added INTEGER NOT NULL DEFAULT 0,
        code_session TEXT, code_until INTEGER) STRICT`,
      `CREATE INDEX pakshi_work_by ON pakshi_work (staff_id)`,
      `CREATE TABLE pakshi_work_items (
        number INTEGER PRIMARY KEY,
        work_id TEXT NOT NULL REFERENCES pakshi_work (id) ON DELETE CASCADE, thing_id TEXT NOT NULL,
        version TEXT, is_listed INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'waiting',
        done_by TEXT, name TEXT, message TEXT,
        is_halfway INTEGER NOT NULL DEFAULT 0) STRICT`,
      `CREATE INDEX pakshi_work_items_state ON pakshi_work_items (work_id, state)`,
      `CREATE INDEX pakshi_work_items_named ON pakshi_work_items (thing_id) WHERE message IS NOT NULL`,
    ],
  ],
  backup: { without: ["pakshi_work", "pakshi_work_items"] },
  handlers: { list: listActivity, people: () => peopleInActivity },
  jobs: [doing(forgetJob, () => forgetOld)],
  schedules: ({ timeZone }) => [
    { name: forgetJob._tag, job: forgetJob._tag, payload: {}, cron: "20 4 * * *", timeZone },
  ],
});
