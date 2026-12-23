import type { D1Database } from "@cloudflare/workers-types";
import type { FormDefinition, Retention } from "@repo/forms-contract";
import { Clock, Effect } from "effect";

import { fingerprints, type Candidate } from "./replay.js";

type Days = NonNullable<Retention["days"]>;
const day = 86_400_000;

export const policies = `CREATE TABLE IF NOT EXISTS forms_retention (
  form TEXT PRIMARY KEY,
  days INTEGER NOT NULL CHECK (days IN (30, 90, 365))
) STRICT`;

export const tombstones = `CREATE TABLE IF NOT EXISTS forms_tombstones (
  form TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  receipt TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  answers_mac TEXT NOT NULL,
  submitted_at INTEGER NOT NULL,
  UNIQUE (form, key_hash)
) STRICT`;

// CROSS JOIN keeps policies in the outer loop so SQLite can seek by form and date.
const expired = `SELECT s.receipt, s.idempotency_key, s.answers
  FROM forms_retention p CROSS JOIN forms_submissions s
  WHERE s.form = p.form AND s.submitted_at <= ? - p.days * ${day}
  LIMIT 25`;

// A policy can change while fingerprints are being computed. Only erase
// receipts that still qualify when the batch writes their tombstones.
const remember = `INSERT INTO forms_tombstones
    (form, key_hash, receipt, owner, answers_mac, submitted_at)
  SELECT s.form, json_extract(b.value, '$.keyHash'), s.receipt, s.owner,
    json_extract(b.value, '$.answersMac'), s.submitted_at
  FROM json_each(?1) b JOIN forms_submissions s ON s.receipt = b.key
  WHERE ?2 IS NULL OR EXISTS (
    SELECT 1 FROM forms_retention p
    WHERE p.form = s.form AND s.submitted_at <= ?2 - p.days * ${day}
  )`;

const removed = `receipt IN (
  SELECT t.receipt FROM json_each(?) b JOIN forms_tombstones t ON t.receipt = b.key
)`;

export function makeRetention(
  db: Pick<D1Database, "prepare" | "batch">,
  definitions: ReadonlyMap<string, FormDefinition>,
  replaySecret: string | undefined,
) {
  const retention = Effect.fnUntraced(function* (form: string) {
    if (!definitions.has(form)) return null;
    const days = yield* Effect.promise(() =>
      db.prepare("SELECT days FROM forms_retention WHERE form = ?").bind(form).first<Days>("days"),
    );
    return { days };
  });

  const setRetention = Effect.fnUntraced(function* (
    form: string,
    days: Days | null,
    previous: Days | null,
  ) {
    if (!definitions.has(form)) return null;
    if (days === null && previous === null) return (yield* retention(form))?.days === null;
    const statement =
      days === null
        ? db.prepare("DELETE FROM forms_retention WHERE form = ? AND days = ?").bind(form, previous)
        : db
            .prepare(`INSERT INTO forms_retention (form, days)
              SELECT ?1, ?2 WHERE (SELECT days FROM forms_retention WHERE form = ?1) IS ?3
              ON CONFLICT (form) DO UPDATE SET days = excluded.days`)
            .bind(form, days, previous);
    const result = yield* Effect.promise(() => statement.run());
    return result.meta.changes === 1;
  });

  async function purge(rows: Candidate[], now: number | null) {
    if (!rows.length) return 0;
    const batch = await fingerprints(rows, replaySecret);
    const writes = [
      db.prepare(remember).bind(batch, now),
      db.prepare(`DELETE FROM forms_inbox WHERE ${removed}`).bind(batch),
      db
        .prepare(`UPDATE forms_uploads SET receipt = NULL, expires_at = 0,
          status = 'discarding', filename = '' WHERE ${removed}`)
        .bind(batch),
    ];
    // Pending deliveries can outlive the notification setting.
    const deliveries = await db
      .prepare(`SELECT name FROM sqlite_schema
      WHERE type = 'table' AND name IN ('email_deliveries','forms_webhook_deliveries')`)
      .all<{ name: string }>();
    for (const { name } of deliveries.results) {
      writes.push(db.prepare(`DELETE FROM ${name} WHERE ${removed}`).bind(batch));
    }
    writes.push(db.prepare(`DELETE FROM forms_submissions WHERE ${removed}`).bind(batch));
    const [insert] = await db.batch(writes);
    return insert?.meta.changes ?? 0;
  }

  const remove = (receipt: string) =>
    Effect.promise(async () => {
      const rows = await db
        .prepare(`SELECT receipt, idempotency_key, answers
          FROM forms_submissions WHERE receipt = ?`)
        .bind(receipt)
        .all<Candidate>();
      return (await purge(rows.results, null)) === 1;
    });

  const expire = Effect.fnUntraced(function* () {
    const now = yield* Clock.currentTimeMillis;
    return yield* Effect.promise(async () => {
      const rows = await db.prepare(expired).bind(now).all<Candidate>();
      return purge(rows.results, now);
    });
  });

  return { retention, setRetention, remove, expire };
}
