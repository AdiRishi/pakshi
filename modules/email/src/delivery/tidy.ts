import { job } from "@repo/module/contract";
import { Database, letOthersIn } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { cleanCopies } from "./cleanup.ts";
import { remember } from "./history.ts";

export const tidyJob = job("email.tidy", {});
const batch = 100;

export const expiredClaim = (sql: Database["Service"]["sql"], now: number) =>
  sql`email_once.forget_at < ${now} AND NOT EXISTS (
    SELECT 1 FROM email_deliveries d JOIN pakshi_jobs j ON j.id = d.job
    WHERE d.communication = email_once.communication)`;

export const tidy = Effect.fn("email.tidy")(function* () {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const deliveries = sql`DELETE FROM email_deliveries WHERE sequence IN (
    SELECT sequence FROM email_deliveries WHERE queued_at < ${now - remember}
      AND NOT EXISTS (SELECT 1 FROM pakshi_jobs WHERE id = email_deliveries.job)
    ORDER BY queued_at, sequence LIMIT ${batch}) RETURNING sequence`;
  const claims = sql`DELETE FROM email_once WHERE key IN (
    SELECT key FROM email_once WHERE ${expiredClaim(sql, now)} LIMIT ${batch}) RETURNING key`;
  for (const remove of [deliveries, claims]) {
    while ((yield* remove).length === batch) yield* letOthersIn;
  }
  yield* cleanCopies(now);
}, Effect.orDie);
