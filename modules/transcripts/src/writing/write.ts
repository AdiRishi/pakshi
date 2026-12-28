import { PermissionSchema } from "@repo/definition/schema";
import type { Said } from "@repo/definition/texts";
import { Files } from "@repo/files";
import { job } from "@repo/module/contract";
import { Database, Jobs, rowsOf, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { listening } from "../listening/cloudflare.ts";
import { ListeningFailed, UsedUp } from "../listening/listening.ts";
import { cut } from "../sound/cut.ts";
import type { Piece } from "../sound/piece.ts";
import { openRecording } from "../sound/recording.ts";
import { cantRead, gone, tooLargeAtOnce } from "../sound/refusals.ts";
import { forStaff } from "../texts/staff/index.ts";
import { linesUntil, readUntil, toMilliseconds } from "./lines.ts";
import { type Cursor, readCursor } from "./progress.ts";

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
const aMinute = 60_000;
const anHour = 60 * aMinute;

/** Without news for so long, nobody is working on a piece. */
export const tooQuiet = 15 * aMinute;
/** A job waits for almost three hours before its last try. */
const longestRetry = 3 * anHour;

/** Each piece can have 8 MB, and all that a Worker does at the same time shares 128 MB. */
const transcriptionSlots = Semaphore.makeUnsafe(4);

const day = 24 * anHour;
const readExpiry = rowsOf(Schema.Struct({ oldest: Schema.Int }));

// A failed request can still cost inference time. Charge the submitted duration, including overlap.
const reserve = Effect.fnUntraced(function* (seconds: number, hoursADay: number) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const allowance = hoursADay * 3600;
  if (seconds > allowance) return yield* staffRefusal("condition", forStaff.said("pieceTooLong"));
  yield* sql`DELETE FROM transcripts_heard WHERE heard_at <= ${now - day}`;
  const [blocked] = yield* readExpiry(sql`SELECT min(heard_at) AS oldest FROM transcripts_heard
    HAVING total(seconds) + ${seconds} > ${allowance}`);
  if (blocked)
    return yield* new UsedUp({
      says: forStaff.said("enoughToday", { hours: hoursADay }),
      retryAt: blocked.oldest + day,
    });
  yield* sql`INSERT INTO transcripts_heard (heard_at, seconds) VALUES (${now}, ${seconds})`;
}, transaction);

const listen = Effect.fnUntraced(function* (piece: Piece, milliseconds: number) {
  const ear = yield* listening;
  if (!ear) return yield* Effect.die(new Error("This Runtime has no Workers AI."));
  if (piece.seconds === 0) return [];
  if (ear.hoursADay !== null) yield* reserve(piece.seconds, ear.hoursADay);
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
  if (!(yield* sql`SELECT 1 FROM transcripts WHERE ${current}`).length) return;
  const heard = yield* listen(piece, until - (yield* Clock.currentTimeMillis));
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
    RETURNING at, byte, share, piece_seconds`);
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
      postpone(claim, says, retryAt ?? started + anHour),
    ),
    transcriptionSlots.withPermitsIfAvailable(1),
  );
  if (Option.isNone(done)) yield* postpone(claim, null, started + aMinute);
});
