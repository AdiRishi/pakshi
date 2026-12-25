import type { Ai } from "@cloudflare/workers-types";
import * as Effect from "effect/Effect";

import { ListeningFailed, NotSound, type Phrase, UsedUp } from "./listening.ts";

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

/** Whisper finds out by itself which language somebody speaks. */
export const cloudflareListening =
  (ai: Ai) =>
  ({ sound, type }: { readonly sound: Uint8Array<ArrayBuffer>; readonly type: string }) =>
    Effect.tryPromise({
      try: () =>
        ai.run("@cf/openai/whisper-large-v3-turbo", {
          audio: { body: new Blob([sound]).stream(), contentType: type },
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
