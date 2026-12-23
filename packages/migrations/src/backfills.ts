import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import * as Schema from "effect/Schema";

export class BackfillError extends Error {}

export interface Backfill {
  readonly id: string;
  readonly revision: string;
}

interface Page {
  readonly revision: string;
  readonly after: string;
  readonly limit: number;
}

const review = Schema.Struct({
  id: Schema.NonEmptyString,
  reason: Schema.Literals(["missing", "ambiguous", "review"]),
});
type Review = typeof review.Type;

export const ReferenceFields = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,63}$/u)),
  collection: Schema.NonEmptyString,
  source: Schema.NonEmptyString,
  reference: Schema.NonEmptyString,
  match: Schema.NonEmptyString,
});
export type ReferenceFields = typeof ReferenceFields.Type;

export const ReferenceTransform = Schema.Struct({
  ...ReferenceFields.fields,
  script: Schema.NonEmptyString.check(Schema.isMaxLength(65_536)),
});

export type BackfillChange =
  | {
      readonly kind: "save";
      readonly id: string;
      readonly statements: readonly [D1PreparedStatement, ...D1PreparedStatement[]];
    }
  | (Review & { readonly kind: "pause"; readonly current: D1PreparedStatement });

export const BackfillProgress = Schema.Union([
  Schema.Struct({ status: Schema.Literals(["complete", "pending"]) }),
  Schema.Struct({ status: Schema.Literal("paused"), records: Schema.Array(review) }),
]);
export type BackfillProgress = typeof BackfillProgress.Type;

/**
 * Read unresolved rows in ID order. A save's final statement must change one row
 * only when the version check succeeded. A pause query returns the unchanged row.
 */
export async function runBackfillBatch(
  db: D1Database,
  { id, revision }: Backfill,
  scope: readonly string[],
  prepare: (page: Page) => Promise<readonly BackfillChange[]>,
): Promise<BackfillProgress> {
  if (!id.trim() || !revision.trim())
    throw new BackfillError("A backfill needs an ID and a Worker revision.");
  const definition = JSON.stringify(scope);
  const pinned = await db.batch<{ revision: string; definition: string; cursor: string }>([
    db.prepare(`CREATE TABLE IF NOT EXISTS migration_backfills (
      id TEXT PRIMARY KEY, revision TEXT NOT NULL, definition TEXT NOT NULL, cursor TEXT NOT NULL
    ) STRICT`),
    db
      .prepare(`INSERT INTO migration_backfills (id,revision,definition,cursor)
      VALUES (?,?,?,'') ON CONFLICT(id) DO NOTHING`)
      .bind(id, revision, definition),
    db.prepare("SELECT revision,definition,cursor FROM migration_backfills WHERE id=?").bind(id),
  ]);
  const saved = pinned.at(-1)?.results[0];
  if (saved?.definition !== definition)
    throw new BackfillError(`Backfill ${id} has a different definition.`);

  const page = { revision: saved.revision, after: saved.cursor, limit: 10 };
  let changes = await prepare(page);
  // An older writer can add an unresolved row behind the cursor.
  if (!changes.length && saved.cursor) changes = await prepare({ ...page, after: "" });
  if (!changes.length) return { status: "complete" };

  const checkpoint = db.prepare(`UPDATE migration_backfills SET cursor=?
    WHERE id=? AND cursor=? AND changes()=1`);
  const statements: D1PreparedStatement[] = [];
  const paused = new Map<number, Review>();
  let previous = saved.cursor;
  for (const change of changes) {
    if (change.kind === "pause") {
      paused.set(statements.length, { id: change.id, reason: change.reason });
      statements.push(change.current);
    } else {
      statements.push(...change.statements);
      // Chaining cursors prevents later saves from jumping over a concurrent edit.
      if (!paused.size) statements.push(checkpoint.bind(change.id, id, previous));
    }
    previous = change.id;
  }
  const results = await db.batch(statements);
  const records = [...paused].flatMap(([index, row]) =>
    results[index]?.results.length ? [row] : [],
  );
  return records.length ? { status: "paused", records } : { status: "pending" };
}
