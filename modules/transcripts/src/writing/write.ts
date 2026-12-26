import { PermissionSchema } from "@repo/definition/schema";
import type { Said } from "@repo/definition/texts";
import { Files } from "@repo/files";
import { job } from "@repo/module/contract";
import { Database, Jobs, transaction } from "@repo/module/runtime";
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
import { readProgress } from "./progress.ts";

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

/** Pakshi Cloud stops a job after 30 seconds, and then nobody would know why. */
const patience = 25_000;
const aMinute = 60_000;
const anHour = 60 * aMinute;

/** Without news for so long, nobody is working on a piece. */
export const tooQuiet = 15 * aMinute;
/** The queue waits for almost three hours before its last try. */
const longestRetry = 3 * anHour;

/** Each piece can have 8 MB, and all that a Worker does at the same time shares 128 MB. */
const desks = Semaphore.makeUnsafe(4);

/** Counts what the model will hear, before it is asked, unless the site has used up its day. */
const mayHear = Effect.fnUntraced(function* (seconds: number, hoursADay: number) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`DELETE FROM transcripts_heard WHERE heard_at <= ${now - 24 * anHour}`;
  const counted = yield* sql`INSERT INTO transcripts_heard (heard_at, seconds)
    SELECT ${now}, ${seconds}
    WHERE (SELECT total(seconds) FROM transcripts_heard) < ${hoursADay * 3600}
    RETURNING seconds`;
  return counted.length > 0;
}, transaction);

const listen = Effect.fnUntraced(function* (piece: Piece, milliseconds: number) {
  const ear = yield* listening;
  if (!ear) return yield* Effect.die(new Error("This Runtime has no Workers AI."));
  if (piece.seconds === 0) return [];
  if (ear.hoursADay !== null && !(yield* mayHear(piece.seconds, ear.hoursADay)))
    return yield* new UsedUp({
      says: forStaff.said("enoughToday", { hours: ear.hoursADay }),
    });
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

/** Saves where a piece stands. A second job that comes late changes nothing. */
const report = Effect.fnUntraced(function* (
  { recording, round, at }: Work,
  status: "writing" | "failed",
  why: Said | null,
  quietFor: number,
) {
  const { sql } = yield* Database;
  yield* sql`UPDATE transcripts SET status = ${status}, why = ${why && JSON.stringify(why)},
      expected_at = ${(yield* Clock.currentTimeMillis) + quietFor}
    WHERE file_id = ${recording} AND round = ${round} AND at = ${at} AND status <> 'done'`;
});

/**
 * Whether nobody has written this piece meanwhile. If somebody has, a new job for it would replace the
 * one for the next piece, and nobody would go on.
 */
const stillWaits = Effect.fnUntraced(function* ({
  recording,
  round,
  at,
}: Pick<Work, "recording" | "round" | "at">) {
  const progress = yield* readProgress(recording);
  return progress?.round === round && progress.at === at && progress.status !== "done";
});

const postpone = Effect.fnUntraced(function* (work: Work, why: Said | null, wait: number) {
  if (!(yield* stillWaits(work))) return;
  const { save } = yield* Jobs;
  const at = new Date((yield* Clock.currentTimeMillis) + wait);
  yield* report(work, "writing", why, wait + tooQuiet);
  yield* yield* save(writeJob, work, { key: work.recording, at });
}, transaction);

const writeNext = Effect.fnUntraced(function* (work: Work) {
  const { recording, round, at } = work;
  const { sql } = yield* Database;
  const { save } = yield* Jobs;
  const started = yield* Clock.currentTimeMillis;
  const progress = yield* readProgress(recording);
  // The queue can bring a job twice, and this piece is written already.
  if (!progress || progress.status === "done" || progress.at !== at || progress.round !== round)
    return;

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
  const heard = yield* listen(piece, started + patience - (yield* Clock.currentTimeMillis));
  const { end, isLast, next: length = progress.piece_seconds } = readUntil(piece, heard);
  // What the model left out of a file that can't be cut would be lost.
  if (!isLast && piece.uncut) return yield* tooLargeAtOnce(piece.uncut);
  const next = piece.placeAt(end);
  const nextAt = toMilliseconds(next.at);
  const keep = Effect.gen(function* () {
    // Another job was faster with this piece and goes on, or the recording is gone or another one.
    if (!(yield* stillWaits(work))) return;
    yield* sql`INSERT INTO transcripts_pieces (file_id, at, lines)
      VALUES (${recording}, ${at}, ${JSON.stringify(linesUntil(end, heard, at + piece.delay))})`;
    yield* sql`UPDATE transcripts SET status = ${isLast ? "done" : "writing"}, why = NULL,
        at = ${nextAt}, byte = ${next.byte}, share = ${isLast ? 1 : next.share},
        piece_seconds = ${length}, expected_at = ${(yield* Clock.currentTimeMillis) + tooQuiet}
      WHERE file_id = ${recording}`;
    if (!isLast) yield* yield* save(writeJob, { ...work, at: nextAt }, { key: recording });
  });
  yield* transaction(keep);
});

export const write = Effect.fn("transcripts.write")(function* (work: Work) {
  const done = yield* writeNext(work).pipe(
    Effect.tapErrorTag("Refusal", ({ message, says = message }) => report(work, "failed", says, 0)),
    Effect.tapErrorTag("ListeningFailed", ({ says }) =>
      report(work, "writing", says, longestRetry),
    ),
    Effect.catchTag("UsedUp", ({ says }) => postpone(work, says, anHour)),
    desks.withPermitsIfAvailable(1),
  );
  if (Option.isNone(done)) yield* postpone(work, null, aMinute);
});
