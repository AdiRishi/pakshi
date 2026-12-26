import { Call, Database, type Noticed, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { forStaff } from "../texts/staff/index.ts";
import { deliverJob } from "./jobs.ts";

const readWaiting = rowsOf(
  Schema.Struct({
    count: Schema.Int,
    since: Schema.NullOr(Schema.Int),
    roomAt: Schema.NullOr(Schema.Int),
  }),
);

/** The emails that `waitForRoom` has put back. No other email is saved for later. */
export const findWaiting = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { timeZone } = (yield* Call).release.definition;
  const [waiting] = yield* readWaiting(sql`SELECT count(*) AS count, min(saved_at) AS since,
      min(due_at) AS roomAt FROM pakshi_jobs
    WHERE name = ${deliverJob._tag} AND attempts = 0 AND is_running = 0
      AND due_at > ${yield* Clock.currentTimeMillis}`);
  if (!waiting?.count || waiting.roomAt === null) return [];
  const one: Noticed = {
    kind: "email.waiting",
    needs: "settings.edit",
    section: "problem",
    title: forStaff.said("waiting.title", { count: waiting.count }),
    detail: forStaff.said("waiting.detail", { from: { moment: waiting.roomAt, timeZone } }),
    count: null,
    at: waiting.since,
    by: null,
    opens: null,
  };
  return [one];
});
