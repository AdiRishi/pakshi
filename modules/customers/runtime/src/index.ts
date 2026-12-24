import type { D1Database } from "@cloudflare/workers-types";
import { Customers } from "@pakshi/customer-service";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

const decodeCustomer = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }));

export function makeCustomers(db: D1Database) {
  const initialize = () =>
    Effect.asVoid(
      Effect.promise(() =>
        db
          .prepare(`CREATE TABLE IF NOT EXISTS customers (
            id TEXT PRIMARY KEY,
            user_id TEXT UNIQUE
          ) STRICT`)
          .run(),
      ),
    );

  const byUser = (userId: string) =>
    db.prepare("SELECT id FROM customers WHERE user_id = ?").bind(userId);

  const resolve = Effect.fnUntraced(function* (userId: string) {
    const [, customer] = yield* Effect.promise(() =>
      db.batch([
        db
          .prepare(`INSERT INTO customers (id, user_id) VALUES (?, ?)
            ON CONFLICT(user_id) DO NOTHING`)
          .bind(crypto.randomUUID(), userId),
        byUser(userId),
      ]),
    );
    return decodeCustomer(customer?.results[0]).id;
  });

  return {
    initialize,
    resolve,
    lookup: (userId: string) => Effect.promise(() => byUser(userId).first<string>("id")),
    userId: (id: string) =>
      Effect.promise(() =>
        db.prepare("SELECT user_id FROM customers WHERE id = ?").bind(id).first<string>("user_id"),
      ),
  };
}

export const customers = (db: D1Database) => Layer.succeed(Customers, makeCustomers(db));
