import { areaOf, Collections } from "@repo/data";
import { Files } from "@repo/files";
import { Call, Database, Jobs, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Transcript } from "../contract/index.ts";
import { listening } from "../listening/cloudflare.ts";
import { gone } from "../sound/refusals.ts";
import { pieceSeconds } from "./lines.ts";
import { readLines, readProgress } from "./progress.ts";
import { stillWaits, tooQuiet, writeJob } from "./write.ts";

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

/**
 * Finds a recording for somebody on the staff who can see an entry that has it, or who has just
 * uploaded it, and the part of Studio where that entry is. The business sees all of them.
 */
const findRecording = Effect.fnUntraced(function* (id: string) {
  const files = yield* Files;
  const { actor, staff } = yield* Call;
  const users = yield* files.usersOf([id]);
  const collections = yield* (yield* Collections).all;
  const places = users.length
    ? users.map(({ owner }) => {
        const collection = collections.get(owner.collection);
        return collection ? areaOf(collection) : null;
      })
    : (["content", "records"] as const);
  const area = places.find(
    (place) => place !== null && (actor === "business" || staff?.areas.includes(place)),
  );
  const file = area && (yield* files.describe([id], { private: true })).get(id);
  return file ? { name: file.name, area } : yield* gone();
});

const show = Effect.fnUntraced(function* (recording: string) {
  const { language } = (yield* Call).staff ?? { language: "en" };
  const now = yield* Clock.currentTimeMillis;
  const progress = yield* readProgress(recording);
  if (!progress) {
    const why = (yield* listening) ? null : noEar[language];
    return { state: "none", share: 0, why, lines: [] } satisfies Transcript;
  }
  const { status, share, why, expected_at } = progress;
  if (status === "writing" && expected_at < now)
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
  const { name, area } = yield* findRecording(recording);
  if (!(yield* listening)) return yield* staffRefusal("condition", noEar);
  const before = yield* show(recording);
  if (before.state === "done" || (before.state === "writing" && before.why === null)) return before;
  const at = (yield* readProgress(recording))?.at ?? 0;
  const expected = (yield* Clock.currentTimeMillis) + tooQuiet;
  yield* batch([
    sql`INSERT INTO transcripts (file_id, status, at, byte, share, piece_seconds, expected_at)
      VALUES (${recording}, 'writing', 0, 0, 0, ${pieceSeconds}, ${expected})
      ON CONFLICT (file_id) DO UPDATE SET status = excluded.status, why = NULL,
        expected_at = excluded.expected_at`,
    yield* stillWaits({ recording, at }),
    jobs.forgetFailure(writeJob, { key: recording }),
    yield* jobs.save(writeJob, { recording, name, area, at }, { key: recording }),
  ]).pipe(
    // It went on by itself in this moment.
    Effect.catchTag("RuleBroken", () => Effect.void),
  );
  return yield* show(recording);
});
