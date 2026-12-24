import { Customers } from "@pakshi/customer-service";
import { Database, defineModule } from "@pakshi/runtime";
import { eq, sql, type SQL } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

const records = sqliteTable("customers_records", {
  id: text("id").primaryKey(),
  userId: text("user_id").unique(),
});

const customers = Effect.gen(function* () {
  const { db, run, batch } = yield* Database;
  const byUser = (userId: string) => db.select().from(records).where(eq(records.userId, userId));

  const resolve = Effect.fnUntraced(function* (userId: string) {
    const id = crypto.randomUUID();
    const [, [customer]] = yield* batch([
      db.insert(records).values({ id, userId }).onConflictDoNothing({ target: records.userId }),
      byUser(userId),
    ]);
    return customer?.id ?? id;
  });
  const lookup = Effect.fnUntraced(function* (userId: string) {
    const [customer] = yield* run(byUser(userId));
    return customer?.id ?? null;
  });
  const find: Customers["Service"]["find"] = Effect.fnUntraced(function* (which) {
    const [column, wanted] =
      "ids" in which ? [records.id, which.ids] : [records.userId, which.userIds];
    return yield* run(
      db
        .select()
        .from(records)
        .where(sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(wanted)}))`),
    );
  });
  const behind = (accounts: SQL) => sql`SELECT id FROM ${records} WHERE user_id IN (${accounts})`;
  return { resolve, lookup, find, behind };
});

export default defineModule({
  name: "customers",
  options: Schema.Struct({}),
  provides: [Customers],
  migrations: [
    ["CREATE TABLE customers_records (id TEXT PRIMARY KEY, user_id TEXT UNIQUE) STRICT"],
  ],
  layer: () => Layer.effect(Customers, customers),
  make: () => Effect.succeed({}),
});
