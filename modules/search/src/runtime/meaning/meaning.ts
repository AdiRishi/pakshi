import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class MeaningFailed extends Schema.TaggedError<
  MeaningFailed,
  { readonly brand: unique symbol }
>("@repo/search/MeaningFailed")("MeaningFailed", {
  doing: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message() {
    return `Cloudflare could not ${this.doing}.`;
  }
}

export interface PassageToSave {
  readonly id: string;
  readonly collection: string;
  readonly entry: string;
  readonly language: string;
  readonly text: string;
}
/** What a text means, in numbers. Those of two texts are close if they mean the same. */
export type Vector = readonly number[];

/** What compares texts by what they mean, outside of the Runtime. */
export interface Meaning {
  readonly vectorOf: (
    text: string,
    as: "question" | "passage",
  ) => Effect.Effect<Vector, MeaningFailed>;
  /** Learns at most `savedAtOnce` passages. `closest` can find them some seconds later. */
  readonly save: (passages: readonly PassageToSave[]) => Effect.Effect<void, MeaningFailed>;
  /** Forgets at most `savedAtOnce` passages. */
  readonly remove: (ids: readonly string[]) => Effect.Effect<void, MeaningFailed>;
  /** Whether it has learned a passage. */
  readonly has: (id: string) => Effect.Effect<boolean, MeaningFailed>;
  /** At most `closestAtOnce` passages, the closest first. */
  readonly closest: (
    vector: Vector,
    among: {
      readonly language: string;
      readonly collections: readonly string[];
      /** Leaves these entries out. */
      readonly besides: readonly string[];
    },
  ) => Effect.Effect<readonly { readonly id: string; readonly closeness: number }[], MeaningFailed>;
}

/** Vectorize takes 1,000 in one write from a Worker. */
export const savedAtOnce = 960;
export const closestAtOnce = 100;

/** A computer without Workers AI and Vectorize finds nothing by meaning. */
export const wordsOnly: Meaning = {
  vectorOf: () => Effect.succeed([]),
  save: () => Effect.void,
  remove: () => Effect.void,
  has: () => Effect.succeed(true),
  closest: () => Effect.succeed([]),
};
