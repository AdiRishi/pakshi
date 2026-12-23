import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const isCredential = Schema.is(Schema.String.check(Schema.isUUID(4)));

export const initializeGuests = (db: D1Database) =>
  Effect.promise(() =>
    db.prepare("CREATE TABLE IF NOT EXISTS guests (id TEXT PRIMARY KEY) STRICT").run(),
  );

async function guestId(credential: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential));
  return new Uint8Array(digest).toHex();
}

export const identifyGuest = Effect.fnUntraced(function* (
  db: D1Database,
  credential: string | undefined,
) {
  if (!isCredential(credential)) return null;
  const id = yield* Effect.promise(() => guestId(credential));
  return yield* Effect.promise(() =>
    db.prepare("SELECT id FROM guests WHERE id = ?").bind(id).first<string>("id"),
  );
});

export const issueGuest = Effect.fnUntraced(function* (db: D1Database, existing?: string) {
  if (existing && (yield* identifyGuest(db, existing))) return existing;
  const credential = crypto.randomUUID();
  const id = yield* Effect.promise(() => guestId(credential));
  yield* Effect.promise(() => db.prepare("INSERT INTO guests (id) VALUES (?)").bind(id).run());
  return credential;
});
