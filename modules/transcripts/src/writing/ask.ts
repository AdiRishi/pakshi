import { permissionOn } from "@repo/definition";
import { write } from "@repo/definition/texts";
import { Files, NewContents } from "@repo/files";
import {
  Call,
  Database,
  Jobs,
  mayDo,
  type ReadThing,
  staffReader,
  staffRefusal,
  type WorkersAi,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Transcript } from "../contract/index.ts";
import { listening } from "../listening/cloudflare.ts";
import { gone } from "../sound/refusals.ts";
import { forStaff } from "../texts/staff/index.ts";
import { pieceSeconds } from "./lines.ts";
import { readLines, readProgress } from "./progress.ts";
import { stillWaits, tooQuiet, type Work, writeJob } from "./write.ts";

interface Asked {
  readonly recording: string;
}

const readAsked = Schema.decodeUnknownOption(Schema.Struct({ recording: Schema.String }));

/** For one that is on no page. */
const unseen = "settings.edit";
const noEar = forStaff.said("notHere");
const stopped = forStaff.said("stoppedOnTheWay");

/**
 * Finds a recording for somebody on the staff who can see an entry that has it, or who has just
 * uploaded it. `needs` is what lets them see it. The business sees all of them.
 */
const findRecording = Effect.fnUntraced(function* (id: string) {
  const files = yield* Files;
  const { actor, staff } = yield* Call;
  const places = (yield* files.usersOf([id])).map(({ owner }) =>
    permissionOn(owner.collection, "read"),
  );
  const needs = places.find((one) => actor === "business" || mayDo(staff, one));
  const isTheirs = needs !== undefined || !places.length;
  const file = isTheirs && (yield* files.describe([id], { private: true })).get(id);
  return file ? { name: file.name, needs: needs ?? unseen } : yield* gone();
});

const show = Effect.fnUntraced(function* (recording: string) {
  const reader = yield* staffReader;
  const now = yield* Clock.currentTimeMillis;
  const progress = yield* readProgress(recording);
  if (!progress) {
    const why = (yield* listening) ? null : write(noEar, reader);
    return { state: "none", share: 0, why, lines: [] } satisfies Transcript;
  }
  const { status, share, why, expected_at } = progress;
  if (status === "writing" && expected_at < now)
    return { state: "failed", share, why: write(stopped, reader), lines: [] } satisfies Transcript;
  return {
    state: status,
    share,
    why: why && write(why, reader),
    lines: status === "done" ? yield* readLines(recording) : [],
  } satisfies Transcript;
});

export const look = Effect.fn("transcripts.look")(function* ({ recording }: Asked) {
  yield* findRecording(recording);
  return yield* show(recording);
});

/** Says that a recording is being written down, from where it stopped if it was before. */
const waitingFor = Effect.fnUntraced(function* ({ recording, round }: Work) {
  const { sql } = yield* Database;
  const expected = (yield* Clock.currentTimeMillis) + tooQuiet;
  return sql`INSERT INTO transcripts
      (file_id, status, at, byte, share, piece_seconds, expected_at, round)
    VALUES (${recording}, 'writing', 0, 0, 0, ${pieceSeconds}, ${expected}, ${round})
    ON CONFLICT (file_id) DO UPDATE SET status = excluded.status, why = NULL,
      expected_at = excluded.expected_at`;
});

/** What was said in the last file goes with it. If somebody had asked for it, it is written again. */
export const writeAgain = Layer.effect(
  NewContents,
  Effect.gen(function* () {
    const context = yield* Effect.context<Database | Files | Jobs | WorkersAi>();
    return Effect.fnUntraced(
      function* ({ id: recording, name, type }) {
        if (!(yield* readProgress(recording))) return [];
        const { sql } = yield* Database;
        const forget = sql<object>`DELETE FROM transcripts WHERE file_id = ${recording}`;
        if (!/^(?:audio|video)\//u.test(type) || !(yield* listening)) return [forget];
        const jobs = yield* Jobs;
        const [user] = yield* (yield* Files).usersOf([recording]);
        const needs = user ? permissionOn(user.owner.collection, "read") : unseen;
        const work = { recording, name, needs, round: crypto.randomUUID(), at: 0 };
        return [
          forget,
          yield* waitingFor(work),
          jobs.forgetFailure(writeJob, { key: recording }),
          yield* jobs.save(writeJob, work, { key: recording }),
        ];
      },
      Effect.catchTag("SchemaError", Effect.die),
      Effect.provideContext(context),
    );
  }),
);

export const ask = Effect.fn("transcripts.ask")(function* ({ recording }: Asked) {
  const { batch } = yield* Database;
  const jobs = yield* Jobs;
  const { name, needs } = yield* findRecording(recording);
  if (!(yield* listening)) return yield* staffRefusal("condition", noEar);
  const before = yield* show(recording);
  if (before.state === "done" || (before.state === "writing" && before.why === null)) return before;
  const { at = 0, round = crypto.randomUUID() } = (yield* readProgress(recording)) ?? {};
  const work = { recording, name, needs, round, at };
  yield* batch([
    yield* waitingFor(work),
    yield* stillWaits(work),
    jobs.forgetFailure(writeJob, { key: recording }),
    yield* jobs.save(writeJob, work, { key: recording }),
  ]).pipe(
    // It went on by itself in this moment.
    Effect.catchTag("RuleBroken", () => Effect.void),
  );
  return yield* show(recording);
});

/** For the activity log. Whoever may not see the recording is refused by the operation itself. */
export const recordingThing: ReadThing<Files> = Effect.fnUntraced(function* (input) {
  const { recording } = Option.getOrElse(readAsked(input), () => ({ recording: "" }));
  const found = yield* Effect.option(findRecording(recording));
  return Option.match(found, {
    onNone: () => null,
    onSome: ({ name, needs }) => ({ kind: "recording", id: recording, name, needs, fields: {} }),
  });
});
