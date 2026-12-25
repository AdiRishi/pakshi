import type { Words } from "@repo/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

const words = Schema.Struct({ en: Schema.String, fr: Schema.String });

/** The model didn't answer. It may the next time. */
export class ListeningFailed extends Schema.TaggedError<
  ListeningFailed,
  { readonly brand: unique symbol }
>("@repo/transcripts/ListeningFailed")("ListeningFailed", { cause: Schema.Defect() }) {
  override get message() {
    return "Workers AI could not listen to a recording.";
  }
  readonly words: Words = {
    en: "Cloudflare could not listen to it.",
    fr: "Cloudflare n'a pas pu l'écouter.",
  };
}

/** Nobody can listen any more today. */
export class UsedUp extends Schema.TaggedError<UsedUp, { readonly brand: unique symbol }>(
  "@repo/transcripts/UsedUp",
)("UsedUp", { words }) {}

/** The bytes aren't a recording, whatever the file is called. */
export class NotSound extends Schema.TaggedError<NotSound, { readonly brand: unique symbol }>(
  "@repo/transcripts/NotSound",
)("NotSound", {}) {}

/** In seconds from the start of the sound. */
export interface Word {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}
/** The words that somebody said without a longer pause. */
export type Phrase = readonly Word[];

interface Ear {
  readonly listen: (sound: {
    readonly sound: Uint8Array<ArrayBuffer>;
    readonly type: string;
  }) => Effect.Effect<readonly Phrase[], ListeningFailed | UsedUp | NotSound>;
  /** For a site whose host pays. `null` where the owner does. */
  readonly hoursADay: number | null;
}

/** The model that writes down speech. A computer without Workers AI has `null`. */
export class Listening extends Context.Service<Listening, Ear | null>()(
  "@repo/transcripts/Listening",
) {
  static readonly layer = (ear: Ear) => Layer.succeed(Listening, ear);
  static readonly none = Layer.succeed(Listening, null);
}
