import { EmailError, type EmailMessage } from "@pakshi/email-service";
import type { Database } from "@pakshi/runtime";
import { asc } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import * as Effect from "effect/Effect";

const messages = sqliteTable("email_private_test_messages", {
  id: integer("id").primaryKey(),
  message: text("message", { mode: "json" }).$type<EmailMessage>().notNull(),
});

const settings = sqliteTable("email_test_settings", {
  id: integer("id").primaryKey(),
  available: integer("available", { mode: "boolean" }).notNull(),
});

export const migrations = [
  [
    `CREATE TABLE email_test_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1), available INTEGER NOT NULL
    ) STRICT`,
  ],
] as const;

/** An email can hold a sign-in code, so a backup leaves them out. */
export const privateMigrations = [
  [
    "CREATE TABLE email_private_test_messages (id INTEGER PRIMARY KEY, message TEXT NOT NULL) STRICT",
  ],
] as const;

/** Keeps the email of a simulated environment, where nothing is really sent. */
export function openTestInbox({ db, run }: Database["Service"]) {
  const unavailable = (message: string) => new EmailError({ message, permanent: false });

  const deliver = Effect.fnUntraced(
    function* (message: EmailMessage) {
      const [setting] = yield* run(db.select().from(settings));
      if (setting?.available === false) return yield* unavailable("The test inbox is unavailable.");
      yield* run(db.insert(messages).values({ message }));
    },
    Effect.catchTag("DatabaseError", ({ message }) => Effect.fail(unavailable(message))),
  );

  const setAvailable = (available: boolean) =>
    Effect.asVoid(
      run(
        db
          .insert(settings)
          .values({ id: 1, available })
          .onConflictDoUpdate({ target: settings.id, set: { available } }),
      ),
    );

  const list = Effect.map(run(db.select().from(messages).orderBy(asc(messages.id))), (rows) =>
    rows.map(({ message }) => message),
  );

  const clear = Effect.asVoid(run(db.delete(messages)));

  return { deliver, setAvailable, list, clear };
}
