import type { Database, DatabaseError, Statement } from "@pakshi/runtime";
import { SaveResult } from "@repo/commerce-contract";
import { sql, type SQL } from "drizzle-orm";
import { Clock, Effect, Option, Schema } from "effect";

export function command<A>(
  schema: Schema.Codec<A>,
  run: (input: A, now: number) => Effect.Effect<SaveResult, DatabaseError>,
) {
  const parse = Schema.decodeUnknownOption(schema, { onExcessProperty: "error" });
  return Effect.fnUntraced(function* (input: A): Effect.fn.Return<SaveResult, DatabaseError> {
    const data = parse(input);
    if (Option.isNone(data)) return { status: "invalid" };
    return yield* run(data.value, yield* Clock.currentTimeMillis);
  });
}

export const digest = (text: string) =>
  Effect.promise(async () => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return new Uint8Array(bytes).toHex();
  });

interface Write {
  operation: string;
  owner?: string;
  input: { readonly idempotencyKey: string };
  condition: SQL;
  /** `saved` is false when a race was lost or the request was answered before. */
  statements: (revision: string, saved: SQL) => readonly Statement[];
}

const decodeRows = Schema.decodeUnknownSync(Schema.Array(Schema.Unknown));
/** The rows of a batch's last statement, which reads what the batch left. */
export const rowsOf = (replies: readonly unknown[]) => decodeRows(replies.at(-1));

const receipt = Schema.decodeUnknownSync(
  Schema.Struct({
    revision: SaveResult.members[0].fields.revision,
    fingerprint: Schema.String,
  }),
);

/** Runs a request once for each idempotency key. A repeat gets the first answer. */
export const write = Effect.fnUntraced(function* (
  { db, batch }: Database["Service"],
  { operation, owner = "", input, condition, statements }: Write,
): Effect.fn.Return<SaveResult, DatabaseError> {
  // Only this batch knows the revision, so a retry or a lost race cannot run the other writes.
  const revision = crypto.randomUUID();
  const fingerprint = yield* digest(JSON.stringify(input));
  const { idempotencyKey } = input;
  const replies = yield* batch([
    db.run(sql`INSERT INTO commerce_writes(operation,owner,idempotency_key,fingerprint,revision)
      SELECT ${operation},${owner},${idempotencyKey},${fingerprint},${revision}
      WHERE ${condition} ON CONFLICT DO NOTHING`),
    ...statements(revision, sql`EXISTS (SELECT 1 FROM commerce_writes WHERE revision=${revision})`),
    db.all(sql`SELECT revision,fingerprint FROM commerce_writes
      WHERE operation=${operation} AND owner=${owner} AND idempotency_key=${idempotencyKey}`),
  ]);
  const [row] = rowsOf(replies);
  if (!row) return { status: "conflict" };
  const saved = receipt(row);
  return saved.fingerprint === fingerprint
    ? { status: "saved", revision: saved.revision }
    : { status: "conflict" };
});
