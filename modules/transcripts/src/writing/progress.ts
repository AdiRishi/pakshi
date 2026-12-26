import { SaidSchema } from "@repo/definition/schema";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Line } from "../contract/index.ts";

const Progress = Schema.Struct({
  status: Schema.Literals(["writing", "failed", "done"]),
  why: Schema.NullOr(Schema.fromJsonString(SaidSchema)),
  at: Schema.Finite,
  byte: Schema.Int,
  share: Schema.Finite,
  piece_seconds: Schema.Int,
  expected_at: Schema.Int,
  round: Schema.String,
});

/** How far a recording is written down. `undefined` if nobody has asked for it. */
export const readProgress = Effect.fnUntraced(function* (recording: string) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.String,
    Result: Progress,
    execute: (id) => sql`SELECT status, why, at, byte, share, piece_seconds, expected_at, round
      FROM transcripts
      WHERE file_id = ${id}`,
  });
  const [progress] = yield* read(recording);
  return progress;
});

export const readLines = Effect.fnUntraced(function* (recording: string) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.String,
    Result: Schema.Struct({ lines: Schema.fromJsonString(Schema.Array(Line)) }),
    execute: (id) => sql`SELECT lines FROM transcripts_pieces WHERE file_id = ${id} ORDER BY at`,
  });
  return (yield* read(recording)).flatMap(({ lines }) => lines);
});
