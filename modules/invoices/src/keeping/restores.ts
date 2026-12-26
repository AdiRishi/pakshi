import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { inBucket } from "./bucket.ts";
import { folder } from "./files.ts";

const Restore = Schema.Struct({ id: Schema.String, takenAt: Schema.Int });
const Named = Schema.Struct({ name: Schema.String });

/** The times that the database went back, of which nobody has read the copies yet. */
export const newRestores = Effect.gen(function* () {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Restore,
    execute: () => sql`SELECT id, taken_at AS takenAt FROM pakshi_restores
      WHERE restored_at > 0 AND id NOT IN (SELECT restore_id FROM invoices_read_back)`,
  });
  return yield* read();
});

/** Whether staff have to say which numbers come next after a restore, as `invoices_read_back.asks`. */
export const answers = {
  /** Every copy is back. */
  sure: 0,
  asked: 1,
  /** Buyers may still have numbers that nobody here knows, such as those of a business that is gone. */
  said: 2,
} as const;

/** Whether staff have to say which numbers come next, because nobody else can know it. */
export const asksForNumbers = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [one] = yield* sql`SELECT 1 FROM invoices_read_back WHERE asks = ${answers.asked} LIMIT 1`;
  return one !== undefined;
});

/** Whether buyers may have numbers that nobody here knows. A new series can meet one of them. */
export const mayHaveForgotten = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [one] = yield* sql`SELECT 1 FROM invoices_read_back WHERE asks <> ${answers.sure} LIMIT 1`;
  return one !== undefined;
});

export const isConfirmed = Effect.flatMap(
  Database,
  ({ sql }) => sql`UPDATE invoices_read_back SET asks = ${answers.said}
    WHERE asks = ${answers.asked}`,
);

/** While this is so, no number is given: a buyer can have it already. */
export const isHeld = Effect.gen(function* () {
  return (yield* newRestores).length > 0 || (yield* asksForNumbers);
});

const nameFile = `${folder}bucket`;
const nameInBucket = inBucket(async (bucket) => (await bucket.get(nameFile))?.text());

const readName = Effect.gen(function* () {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Named,
    execute: () => sql`SELECT name FROM invoices_bucket`,
  });
  return (yield* read())[0]?.name;
});

/** Gives the bucket a name, before the first copy is in it, and remembers that name. */
export const nameBucket = Effect.gen(function* () {
  if ((yield* readName) !== undefined) return;
  const { sql } = yield* Database;
  const known = yield* nameInBucket;
  const name = known ?? crypto.randomUUID();
  if (known === undefined) yield* inBucket((bucket) => bucket.put(nameFile, name));
  yield* sql`INSERT INTO invoices_bucket SELECT ${name}
    WHERE NOT EXISTS (SELECT 1 FROM invoices_bucket)`;
});

/**
 * Whether the bucket is the one that got every copy, also of what this database has forgotten. A
 * backup that is put into a new site brings the name of the old bucket along, and the new one has none.
 */
export const hasSameBucket = Effect.gen(function* () {
  const [here, there] = [yield* readName, yield* nameInBucket];
  return there !== undefined && (here === undefined || here === there);
});

/** The new bucket of a restored site gets a name of its own. */
export const forgetBucket = Effect.flatMap(Database, ({ sql }) => sql`DELETE FROM invoices_bucket`);
