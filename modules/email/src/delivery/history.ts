import type { InputOf } from "@repo/module/contract";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { DeliveryRecord, type email } from "../contract/index.ts";

/** Longer than a job or a colleague can bring an email back. */
export const remember = 31 * 86_400_000;

export const providerTimeout = 60_000;

const records = rowsOf(Schema.Struct({ ...DeliveryRecord.fields, test: Schema.BooleanFromBit }));

export const history = Effect.fn("email.history")(function* ({
  id,
}: InputOf<typeof email, "history">) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const template = id === undefined ? sql`1` : sql`d.template = ${id}`;
  return yield* records(sql`SELECT d.id, d.template, d.language, d.test, d.queued_at AS queuedAt,
    CASE WHEN d.skipped_at IS NULL THEN a.trouble END AS trouble,
    coalesce(d.skipped_at, a.updated_at, d.queued_at) AS updatedAt,
    (SELECT count(*) FROM email_attempts WHERE delivery = d.id) AS attempts,
    CASE WHEN d.skipped_at IS NOT NULL THEN 'skipped'
      WHEN a.state = 'sending' THEN iif(a.updated_at <= ${now - providerTimeout}, 'uncertain', 'queued')
      WHEN a.state IN ('captured', 'accepted', 'refused', 'uncertain') THEN a.state
      WHEN f.status = 'failed' THEN 'failed'
      ELSE coalesce(a.state, 'queued') END AS state
    FROM email_deliveries d
    LEFT JOIN email_attempts a ON a.number = (SELECT max(number) FROM email_attempts WHERE delivery = d.id)
    LEFT JOIN pakshi_jobs_failed f ON f.id = d.job
    WHERE d.queued_at >= ${now - remember} AND ${template}
    ORDER BY d.queued_at DESC, d.rowid DESC LIMIT 100`);
}, Effect.orDie);
