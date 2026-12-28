import type {
  Ai,
  Ai_Cf_Openai_Whisper_Large_V3_Turbo_Output as WhisperOutput,
} from "@cloudflare/workers-types";
import { WorkersAi } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";
import {
  ListeningFailed,
  NotSound,
  type Phrase,
  type Sound,
  UsedUp,
  type Word,
} from "./listening.ts";

/** Cloudflare lists these at https://developers.cloudflare.com/workers-ai/platform/errors/. */
const codes = { usedUp: "3036", cannotDecode: "3030" };

const explain = (cause: unknown) => {
  const code = /\b(\d{4}):/u.exec(String(cause))?.[1];
  if (code === codes.cannotDecode) return new NotSound();
  if (code === codes.usedUp)
    return new UsedUp({
      says: forStaff.said("usedUp"),
    });
  return new ListeningFailed({ cause });
};

/** Sends the parts one after the other. A `Blob` would copy them. */
const streamOf = (parts: Sound["sound"]) =>
  new ReadableStream<Uint8Array>({
    start(stream) {
      for (const part of parts) stream.enqueue(part);
      stream.close();
    },
  });

const missingTimings = () =>
  new ListeningFailed({ cause: new Error("Whisper returned speech without word timings.") });

const timedPhrases = Effect.fnUntraced(function* ({ text, segments = [] }: WhisperOutput) {
  const phrases: Phrase[] = [];
  for (const segment of segments) {
    const words: Word[] = [];
    for (const { word, start, end } of segment.words ?? []) {
      if (word === undefined || start === undefined || end === undefined)
        return yield* missingTimings();
      words.push({ text: word, start, end });
    }
    if (words.length) phrases.push(words);
    else if (segment.text?.trim()) return yield* missingTimings();
  }
  if (!phrases.length && text.trim()) return yield* missingTimings();
  return phrases;
});

/** Whisper finds out by itself which language somebody speaks. */
const listenWith =
  (ai: Ai) =>
  ({ sound, type }: Sound) =>
    Effect.tryPromise({
      try: () =>
        ai.run("@cf/openai/whisper-large-v3-turbo", {
          audio: { body: streamOf(sound), contentType: type },
          // Without these two, it makes up words in a silence and repeats itself.
          vad_filter: true,
          condition_on_previous_text: false,
        }),
      catch: explain,
    }).pipe(Effect.flatMap(timedPhrases));

/** The model that writes down speech. A computer without Workers AI has `null`. */
export const listening = Effect.map(
  WorkersAi,
  (found) => found && { listen: listenWith(found.ai), hoursADay: found.hoursHeardADay },
);
