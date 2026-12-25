import { areaOf, Collections } from "@repo/data";
import { Files } from "@repo/files";
import { Call, Database, Jobs, staffRefusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Transcript } from "../contract/index.ts";
import { Listening } from "../listening/listening.ts";
import { gone } from "../sound/recording.ts";
import { pieceSeconds } from "./lines.ts";
import { readLines, readProgress } from "./progress.ts";
import { writeJob } from "./write.ts";

interface Asked {
  readonly recording: string;
}

const noEar = {
  en: "Pakshi can't listen on this computer. It works once the site is online, because Cloudflare's AI does it.",
  fr: "Pakshi ne peut pas écouter sur cet ordinateur. Cela marche une fois le site en ligne, car c'est l'IA de Cloudflare qui le fait.",
};
const stopped = {
  en: "It stopped on the way. Start it again, and it goes on from there.",
  fr: "Cela s'est arrêté en route. Relancez, et cela reprend à cet endroit.",
};

/** A piece takes less than a minute. After this long without news, nobody is working on it. */
const tooQuiet = 15 * 60_000;

/** Finds a recording for somebody who can see an entry that has it, or who has just uploaded it. */
const findRecording = Effect.fnUntraced(function* (id: string) {
  const files = yield* Files;
  const { staff } = yield* Call;
  const users = yield* files.usersOf([id]);
  const collections = yield* (yield* Collections).all;
  const isTheirs = users.some(({ owner }) => {
    const collection = collections.get(owner.collection);
    const area = collection && areaOf(collection);
    return area && staff?.areas.includes(area);
  });
  const file =
    isTheirs || !users.length
      ? (yield* files.describe([id], { private: true })).get(id)
      : undefined;
  return file ?? (yield* gone());
});

const show = Effect.fnUntraced(function* (recording: string) {
  const { language } = (yield* Call).staff ?? { language: "en" };
  const now = yield* Clock.currentTimeMillis;
  const progress = yield* readProgress(recording);
  if (!progress) {
    const why = (yield* Listening) ? null : noEar[language];
    return { state: "none", share: 0, why, lines: [] } satisfies Transcript;
  }
  const { status, share, why, changed_at } = progress;
  if (status === "writing" && !why && changed_at < now - tooQuiet)
    return { state: "failed", share, why: stopped[language], lines: [] } satisfies Transcript;
  return {
    state: status,
    share,
    why: why && why[language],
    lines: status === "done" ? yield* readLines(recording) : [],
  } satisfies Transcript;
});

export const look = Effect.fn("transcripts.look")(function* ({ recording }: Asked) {
  yield* findRecording(recording);
  return yield* show(recording);
});

export const ask = Effect.fn("transcripts.ask")(function* ({ recording }: Asked) {
  const { sql, batch } = yield* Database;
  const jobs = yield* Jobs;
  const { name } = yield* findRecording(recording);
  if (!(yield* Listening)) return yield* staffRefusal("condition", noEar);
  const before = yield* show(recording);
  if (before.state === "done" || (before.state === "writing" && before.why === null)) return before;
  const at = (yield* readProgress(recording))?.at ?? 0;
  yield* batch([
    sql`INSERT INTO transcripts (file_id, status, at, byte, share, piece_seconds, changed_at)
      VALUES (${recording}, 'writing', 0, 0, 0, ${pieceSeconds}, ${yield* Clock.currentTimeMillis})
      ON CONFLICT (file_id) DO UPDATE SET status = excluded.status, why = NULL,
        changed_at = excluded.changed_at`,
    yield* jobs.save(writeJob, { recording, name, at }, { key: recording }),
  ]);
  // The failure of the last try isn't true any more, so it leaves Studio's first page.
  yield* jobs.runAgain([`${writeJob._tag}:${recording}`]);
  return yield* show(recording);
});
