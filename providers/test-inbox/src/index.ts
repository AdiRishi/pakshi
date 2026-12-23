import type { D1Database } from "@cloudflare/workers-types";
import type { Message } from "@pakshi/email-service";
import * as Effect from "effect/Effect";

export function makeTestInbox(db: D1Database) {
  const initialize = () =>
    Effect.asVoid(
      Effect.promise(() =>
        db.batch([
          db.prepare(`CREATE TABLE IF NOT EXISTS test_inbox (
            delivery_id TEXT PRIMARY KEY,
            receipt TEXT NOT NULL,
            form TEXT NOT NULL,
            destination TEXT NOT NULL
          ) STRICT`),
          db.prepare(`CREATE TABLE IF NOT EXISTS test_inbox_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            available INTEGER NOT NULL
          ) STRICT`),
        ]),
      ),
    );

  const setAvailable = (available: boolean) =>
    Effect.asVoid(
      Effect.promise(() =>
        db
          .prepare(`INSERT INTO test_inbox_settings (id, available) VALUES (1, ?)
          ON CONFLICT(id) DO UPDATE SET available = excluded.available`)
          .bind(Number(available))
          .run(),
      ),
    );

  const send = Effect.fnUntraced(function* (message: Message) {
    const available = yield* Effect.promise(() =>
      db.prepare("SELECT available FROM test_inbox_settings").first<number>("available"),
    );
    if (available === 0) return yield* Effect.fail("Test inbox unavailable");
    yield* Effect.promise(() =>
      db
        .prepare(`INSERT INTO test_inbox (delivery_id, receipt, form, destination)
        VALUES (?, ?, ?, ?) ON CONFLICT(delivery_id) DO NOTHING`)
        .bind(message.deliveryId, message.receipt, message.form, message.destination)
        .run(),
    );
  });

  const list = Effect.fnUntraced(function* () {
    const inbox = yield* Effect.promise(() =>
      db
        .prepare(`SELECT delivery_id AS deliveryId, receipt, form, destination
        FROM test_inbox ORDER BY rowid`)
        .all<Message>(),
    );
    return inbox.results;
  });

  return { initialize, setAvailable, send, list };
}
