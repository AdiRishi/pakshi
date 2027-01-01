import { SaidSchema, TranscriptLines } from "@repo/definition/schema";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Cursor = Schema.Struct({
  at: Schema.Finite,
  byte: Schema.Int,
  share: Schema.Finite,
  piece_seconds: Schema.Int,
});
export type Cursor = typeof Cursor.Type;
export const cursorColumns = Object.keys(Cursor.fields).join(", ");
export const readCursor = rowsOf(Cursor);

const Progress = Schema.Struct({
  status: Schema.Literals(["writing", "failed", "done"]),
  why: Schema.NullOr(Schema.fromJsonString(SaidSchema)),
  ...Cursor.fields,
  expected_at: Schema.Int,
  round: Schema.String,
});
const progressColumns = Object.keys(Progress.fields).join(", ");
const readRows = rowsOf(Progress);

/** How far a recording is written down. `undefined` if nobody has asked for it. */
export const readProgress = Effect.fnUntraced(function* (recording: string) {
  const { sql } = yield* Database;
  const [progress] = yield* readRows(
    sql`SELECT ${sql.literal(progressColumns)} FROM transcripts WHERE file_id = ${recording}`,
  );
  return progress;
});

const readPieces = rowsOf(Schema.Struct({ lines: Schema.fromJsonString(TranscriptLines) }));
export const readLines = Effect.fnUntraced(function* (recording: string) {
  const { sql } = yield* Database;
  const pieces = yield* readPieces(
    sql`SELECT lines FROM transcripts_pieces WHERE file_id = ${recording} ORDER BY at`,
  );
  return pieces.flatMap(({ lines }) => lines);
});
