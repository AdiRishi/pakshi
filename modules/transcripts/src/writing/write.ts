import { PermissionSchema } from "@repo/definition/schema";
import type { Said } from "@repo/definition/texts";
import { hour, minute } from "@repo/definition/time";
import { Files } from "@repo/files";
import { job } from "@repo/module/contract";
import { type AudioService, Database, Jobs, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { SqlError } from "effect/sql/SqlError";

import { listening } from "../listening/cloudflare.ts";
import { ListeningFailed, UsedUp } from "../listening/listening.ts";
import { cut } from "../sound/cut.ts";
import type { Piece } from "../sound/piece.ts";
import { openRecording } from "../sound/recording.ts";
import { cantRead, gone, tooLargeAtOnce } from "../sound/refusals.ts";
import { forStaff } from "../texts/staff/index.ts";
import { linesUntil, readUntil, toMilliseconds } from "./lines.ts";
import { type Cursor, cursorColumns, readCursor } from "./progress.ts";

/** Writes down the piece that starts at the second `at`, and leaves the rest to the next one. */
export const writeJob = job("transcripts.write_piece", {
  recording: Schema.String,
  /** What staff call the file, and the part of Studio where they see it. */
  name: Schema.String,
  /** Of whoever sees that it failed. */
  needs: PermissionSchema,
  /** The file can be replaced while this waits. */
  round: Schema.String,
  at: Schema.Finite,
});
export type Work = typeof writeJob.payloadSchema.Type;

/** A piece takes some seconds. */
const patience = 25_000;

/** Without news for so long, nobody is working on a piece. */
export const tooQuiet = 15 * minute;
/** A job waits for almost three hours before its last try. */
const longestRetry = 3 * hour;

/** Each piece can have 8 MB, and all that a Worker does at the same time shares 128 MB. */
const transcriptionSlots = Semaphore.makeUnsafe(4);

const unavailable = () => new UsedUp({ says: forStaff.said("unavailable") });

// Only the first callback resumes this job, even if the host loses the acknowledgement.
const admit = (audio: AudioService, seconds: number, deadline: number) =>
  Effect.callback<void, UsedUp>((resume) => {
    void audio
      .submit(Math.ceil(seconds), deadline, async () => resume(Effect.void))
      .then(
        (decision) => {
          if (decision.kind === "wait")
            resume(
              Effect.fail(
                new UsedUp({
                  says: forStaff.said(decision.roomAt === null ? "paused" : "enoughToday"),
                  ...(decision.roomAt !== null && { retryAt: decision.roomAt }),
                }),
              ),
            );
          else if (decision.kind === "unavailable") resume(Effect.fail(unavailable()));
        },
        () => resume(Effect.fail(unavailable())),
      );
  });

const listen = Effect.fnUntraced(function* (
  piece: Piece,
  until: number,
  current: Effect.Effect<boolean, SqlError>,
) {
  const ear = yield* listening;
  if (!ear) return yield* Effect.die(new Error("This Runtime has no Workers AI."));
  if (piece.seconds === 0) return [];
  const now = yield* Clock.currentTimeMillis;
  if (now >= until) return yield* unavailable();
  yield* admit(ear.audio, piece.seconds, until).pipe(
    Effect.timeoutOrElse({
      duration: until - now,
      orElse: () => Effect.fail(unavailable()),
    }),
  );
  if (!(yield* current)) return null;
  const milliseconds = until - (yield* Clock.currentTimeMillis);
  if (milliseconds <= 0) return yield* unavailable();
  return yield* ear.listen(piece).pipe(
    Effect.catchTag("NotSound", cantRead),
    Effect.timeoutOrElse({
      duration: milliseconds,
      orElse: () =>
        Effect.fail(piece.uncut ? tooLargeAtOnce(piece.uncut) : new ListeningFailed(tookTooLong)),
    }),
  );
});
const tookTooLong = { cause: new Error("It took too long.") };

interface Claim {
  readonly work: Work;
  readonly until: number;
}

const report = Effect.fnUntraced(function* (
  { work: { recording, round, at }, until }: Claim,
  status: "writing" | "failed",
  why: Said | null,
  expected: number,
) {
  const { sql } = yield* Database;
  const changed = yield* sql`UPDATE transcripts SET status = ${status}, lease_until = 0,
      why = ${why && JSON.stringify(why)}, expected_at = ${expected}
    WHERE file_id = ${recording} AND round = ${round} AND at = ${at}
      AND lease_until = ${until} RETURNING file_id`;
  return changed.length > 0;
});

const postpone = Effect.fnUntraced(function* (claim: Claim, why: Said | null, retryAt: number) {
  if (!(yield* report(claim, "writing", why, retryAt + tooQuiet))) return;
  const { save } = yield* Jobs;
  const { work } = claim;
  const enqueue = yield* save(writeJob, work, { key: work.recording, at: new Date(retryAt) });
  yield* enqueue;
}, transaction);

const writeNext = Effect.fnUntraced(function* ({ work, until }: Claim, progress: Cursor) {
  const { recording, round, at } = work;
  const { sql } = yield* Database;
  const { save } = yield* Jobs;
  const current = sql`file_id = ${recording} AND round = ${round} AND at = ${at}
    AND lease_until = ${until}`;
  const file = (yield* (yield* Files).describe([recording], { private: true })).get(recording);
  if (!file) return yield* gone();
  const piece = yield* cut(
    yield* openRecording(recording, file.bytes),
    file.type,
    progress,
    progress.piece_seconds,
  ).pipe(
    Effect.timeoutOrElse({
      duration: patience,
      orElse: () => Effect.fail(new ListeningFailed(tookTooLong)),
    }),
  );
  // The recording may have been replaced while the bucket was streaming the piece.
  const valid = Effect.map(
    sql`SELECT 1 FROM transcripts WHERE ${current}`,
    (rows) => rows.length > 0,
  );
  if (!(yield* valid)) return;
  const heard = yield* listen(piece, until, valid);
  if (!heard) return;
  const { end, isLast, next: length = progress.piece_seconds } = readUntil(piece, heard);
  // What the model left out of a file that can't be cut would be lost.
  if (!isLast && piece.uncut) return yield* tooLargeAtOnce(piece.uncut);
  const next = piece.placeAt(end);
  const nextAt = toMilliseconds(next.at);
  const keep = Effect.gen(function* () {
    const changed =
      yield* sql`UPDATE transcripts SET status = ${isLast ? "done" : "writing"}, why = NULL,
        at = ${nextAt}, byte = ${next.byte}, share = ${isLast ? 1 : next.share},
        piece_seconds = ${length}, lease_until = 0, expected_at = ${(yield* Clock.currentTimeMillis) + tooQuiet}
      WHERE ${current} RETURNING file_id`;
    if (!changed.length) return;
    yield* sql`INSERT INTO transcripts_pieces (file_id, at, lines)
      VALUES (${recording}, ${at}, ${JSON.stringify(linesUntil(end, heard, at + piece.delay))})`;
    if (!isLast) {
      const enqueue = yield* save(writeJob, { ...work, at: nextAt }, { key: recording });
      yield* enqueue;
    }
  });
  yield* transaction(keep);
});

export const write = Effect.fn("transcripts.write")(function* (work: Work) {
  const { recording, round, at } = work;
  const { sql } = yield* Database;
  const started = yield* Clock.currentTimeMillis;
  const claim = { work, until: started + patience };
  const [progress] =
    yield* readCursor(sql`UPDATE transcripts SET status = 'writing', lease_until = ${claim.until}, why = NULL
    WHERE file_id = ${recording} AND round = ${round} AND at = ${at}
      AND status <> 'done' AND lease_until <= ${started}
    RETURNING ${sql.literal(cursorColumns)}`);
  if (!progress) return;

  const done = yield* writeNext(claim, progress).pipe(
    Effect.tapErrorTag("Refusal", ({ message, says = message }) =>
      report(claim, "failed", says, 0),
    ),
    Effect.tapErrorTag("ListeningFailed", ({ says }) =>
      report(claim, "writing", says, started + longestRetry),
    ),
    Effect.tapDefect(() =>
      report(claim, "writing", forStaff.said("notHeard"), started + longestRetry),
    ),
    Effect.catchTag("UsedUp", ({ says, retryAt }) =>
      postpone(claim, says, retryAt ?? started + hour),
    ),
    transcriptionSlots.withPermitsIfAvailable(1),
  );
  if (Option.isNone(done)) yield* postpone(claim, null, started + minute);
});
