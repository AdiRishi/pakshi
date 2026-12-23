import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { SaveResult } from "@repo/commerce-contract";
import { Clock, Effect, Option, Schema } from "effect";

export type Database = Pick<D1Database, "prepare" | "batch">;
export const table = `CREATE TABLE IF NOT EXISTS commerce_writes (
  operation TEXT NOT NULL, owner TEXT NOT NULL, idempotency_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL, revision TEXT UNIQUE NOT NULL,
  PRIMARY KEY(operation,owner,idempotency_key)
) STRICT`;

export function command<A>(
  schema: Schema.Codec<A>,
  run: (input: A, now: number) => Promise<SaveResult>,
) {
  const parse = Schema.decodeUnknownOption(schema, { onExcessProperty: "error" });
  return Effect.fnUntraced(function* (input: A): Effect.fn.Return<SaveResult> {
    const data = parse(input);
    if (Option.isNone(data)) return { status: "invalid" };
    const now = yield* Clock.currentTimeMillis;
    return yield* Effect.promise(() => run(data.value, now));
  });
}

export async function digest(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(bytes).toHex();
}

type Value = string | number | null;

interface Write {
  operation: string;
  owner?: string;
  input: { readonly idempotencyKey: string };
  condition: string;
  params: readonly Value[];
  statements: (revision: string) => D1PreparedStatement[];
}

const receipt = Schema.decodeUnknownSync(
  Schema.Struct({
    revision: SaveResult.members[0].fields.revision,
    fingerprint: Schema.String,
  }),
);

// Each batch gets a fresh revision. A losing race or a retry cannot run the
// dependent writes, even when its idempotency key names a successful request.
export const guard = "EXISTS (SELECT 1 FROM commerce_writes WHERE revision=?)";

export async function write(
  db: Database,
  { operation, owner = "", input, condition, params, statements }: Write,
): Promise<SaveResult> {
  const revision = crypto.randomUUID();
  const fingerprint = await digest(JSON.stringify(input));
  const key = [operation, owner, input.idempotencyKey];
  const result = await db.batch([
    db
      .prepare(`INSERT INTO commerce_writes(operation,owner,idempotency_key,fingerprint,revision)
      SELECT ?,?,?,?,? WHERE ${condition} ON CONFLICT DO NOTHING`)
      .bind(...key, fingerprint, revision, ...params),
    ...statements(revision),
    db
      .prepare(`SELECT revision,fingerprint FROM commerce_writes
      WHERE operation=? AND owner=? AND idempotency_key=?`)
      .bind(...key),
  ]);
  const row = result.at(-1)?.results[0];
  if (!row) return { status: "conflict" };
  const saved = receipt(row);
  return saved.fingerprint === fingerprint
    ? { status: "saved", revision: saved.revision }
    : { status: "conflict" };
}
