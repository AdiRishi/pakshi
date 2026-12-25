import { Files } from "@repo/files";
import { Database, Jobs, staffRefusal, type Words } from "@repo/runtime";
import { call } from "@repo/runtime/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Listening, ListeningFailed, UsedUp } from "../listening/listening.ts";
import { cut } from "../sound/cut.ts";
import type { Piece } from "../sound/piece.ts";
import { gone, openRecording } from "../sound/recording.ts";
import { linesUntil, readUntil, toMilliseconds } from "./lines.ts";
import { readProgress } from "./progress.ts";

/** Writes down the piece that starts at the second `at`, and leaves the rest to the next one. */
export const writeJob = call("transcripts.write_piece", {
  input: { recording: Schema.String, name: Schema.String, at: Schema.Finite },
  output: Schema.Void,
});
type Work = typeof writeJob.payloadSchema.Type;

/** Pakshi Cloud stops a job after 30 seconds, and then nobody would know why. */
const patience = "25 seconds";
const anHour = 3_600_000;

const tooLongAtOnce = () =>
  staffRefusal("invalid", {
    en: "This recording is too long to hear in one go, and Pakshi can't cut this kind of file. Save it as MP4, M4A or MP3.",
    fr: "Cet enregistrement est trop long pour être écouté en une fois, et Pakshi ne peut pas découper ce type de fichier. Enregistrez-le en MP4, M4A ou MP3.",
  });

/** Whether this site has used up what its host lets it listen to in a day. */
const hasHeardEnough = Effect.fnUntraced(function* (hoursADay: number) {
  const { sql } = yield* Database;
  const aDayAgo = (yield* Clock.currentTimeMillis) - 24 * anHour;
  const [{ seconds } = { seconds: 0 }] = yield* sql<{ seconds: number }>`
    SELECT total(heard) AS seconds FROM transcripts_pieces WHERE heard_at > ${aDayAgo}`;
  return seconds >= hoursADay * 3600;
});

const listen = Effect.fnUntraced(function* (piece: Piece) {
  const ear = yield* Listening;
  if (!ear) return yield* Effect.die(new Error("This Runtime has no Workers AI."));
  if (!piece.sound.length) return [];
  if (ear.hoursADay !== null && (yield* hasHeardEnough(ear.hoursADay)))
    return yield* new UsedUp({
      words: {
        en: `Pakshi has listened to ${ear.hoursADay} hours for this site today. It goes on tomorrow.`,
        fr: `Pakshi a écouté ${ear.hoursADay} heures pour ce site aujourd'hui. Cela reprend demain.`,
      },
    });
  return yield* ear.listen(piece).pipe(
    Effect.catchTag("NotSound", () =>
      staffRefusal("invalid", {
        en: "Pakshi can't read this file. Save the recording as MP4, M4A or MP3.",
        fr: "Pakshi ne peut pas lire ce fichier. Enregistrez-le en MP4, M4A ou MP3.",
      }),
    ),
    Effect.timeoutOrElse({
      duration: patience,
      orElse: () =>
        Effect.fail(
          piece.seconds === Infinity
            ? tooLongAtOnce()
            : new ListeningFailed({ cause: new Error("It took too long.") }),
        ),
    }),
  );
});

/** Saves that something is in the way. A second job that comes late changes nothing. */
const sayWhy = Effect.fnUntraced(function* (
  { recording, at }: Work,
  status: "writing" | "failed",
  why: Words,
) {
  const { sql } = yield* Database;
  return sql`UPDATE transcripts SET status = ${status}, why = ${JSON.stringify(why)},
      changed_at = ${yield* Clock.currentTimeMillis}
    WHERE file_id = ${recording} AND at = ${at} AND status <> 'done'`;
});

const writeNext = Effect.fnUntraced(function* (work: Work) {
  const { recording, name, at } = work;
  const { sql, batch } = yield* Database;
  const { save } = yield* Jobs;
  const progress = yield* readProgress(recording);
  // The queue can bring a job twice, and this piece is written already.
  if (!progress || progress.status === "done" || progress.at !== at) return;

  const file = (yield* (yield* Files).describe([recording], { private: true })).get(recording);
  if (!file) return yield* gone();
  const piece = yield* cut(
    yield* openRecording(recording, file.bytes),
    file.type,
    progress,
    progress.piece_seconds,
  );
  const heard = yield* listen(piece);
  const { end, isLast, next: length = progress.piece_seconds } = readUntil(piece, heard);
  // What the model left out of a file that can't be cut would be lost.
  if (!isLast && piece.seconds === Infinity) return yield* tooLongAtOnce();
  const next = piece.placeAt(end);
  const nextAt = toMilliseconds(next.at);
  const now = yield* Clock.currentTimeMillis;
  yield* batch([
    sql`INSERT INTO transcripts_pieces (file_id, at, lines, heard, heard_at)
      VALUES (${recording}, ${at}, ${JSON.stringify(linesUntil(end, heard, at))},
        ${Math.min(piece.seconds, progress.piece_seconds)}, ${now})`,
    sql`UPDATE transcripts SET status = ${isLast ? "done" : "writing"}, why = NULL,
        at = ${nextAt}, byte = ${next.byte}, share = ${isLast ? 1 : next.share},
        piece_seconds = ${length}, changed_at = ${now}
      WHERE file_id = ${recording}`,
    ...(isLast ? [] : [yield* save(writeJob, { recording, name, at: nextAt }, { key: recording })]),
  ]).pipe(
    // Another job was faster with this piece and goes on, or somebody has deleted the recording.
    Effect.catchTag("RuleBroken", () => Effect.void),
  );
});

export const write = Effect.fn("transcripts.write")((work: Work) =>
  writeNext(work).pipe(
    Effect.tapErrorTag("Refusal", ({ message, words }) =>
      Effect.flatten(sayWhy(work, "failed", words ?? { en: message, fr: message })),
    ),
    Effect.tapErrorTag("ListeningFailed", ({ words }) =>
      Effect.flatten(sayWhy(work, "writing", words)),
    ),
    Effect.catchTag("UsedUp", ({ words }) =>
      Effect.gen(function* () {
        const { batch } = yield* Database;
        const { save } = yield* Jobs;
        const at = new Date((yield* Clock.currentTimeMillis) + anHour);
        yield* batch([
          yield* sayWhy(work, "writing", words),
          yield* save(writeJob, work, { key: work.recording, at }),
        ]);
      }),
    ),
  ),
);
