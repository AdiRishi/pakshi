import type { Ai } from "@cloudflare/workers-types";
import { WorkersAi } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { ListeningFailed, NotSound, type Phrase, type Sound, UsedUp } from "./listening.ts";

/** Cloudflare lists these at https://developers.cloudflare.com/workers-ai/platform/errors/. */
const codes = { usedUp: "3036", cannotDecode: "3030" };

const explain = (cause: unknown) => {
  const code = /\b(\d{4}):/u.exec(String(cause))?.[1];
  if (code === codes.cannotDecode) return new NotSound();
  if (code === codes.usedUp)
    return new UsedUp({
      words: {
        en: "Cloudflare's free allowance for today is used up. It goes on tomorrow, or sooner once the Cloudflare account has the Workers Paid plan.",
        fr: "Le quota gratuit de Cloudflare pour aujourd'hui est épuisé. Cela reprend demain, ou plus tôt si le compte Cloudflare passe à l'offre Workers Paid.",
      },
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
    }).pipe(
      Effect.map(({ segments = [] }) =>
        segments.map(({ words = [] }): Phrase =>
          words.map(({ word = "", start = 0, end = 0 }) => ({ text: word, start, end })),
        ),
      ),
    );

/** The model that writes down speech. A computer without Workers AI has `null`. */
export const listening = Effect.map(
  WorkersAi,
  (found) => found && { listen: listenWith(found.ai), hoursADay: found.hoursHeardADay },
);
