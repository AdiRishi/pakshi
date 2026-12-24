import type { AtLeastOne, Keys, References, ValueOf } from "./infer.js";
import type { Fields } from "./types.js";

/** The fields with one plain value, which a list can be ordered by. */
export type Plain<F extends Fields> = Keys<
  F,
  "text" | "integer" | "number" | "boolean" | "date" | "datetime" | "select" | "money" | "media"
>;

type Range<T> = Readonly<Record<"gt" | "gte" | "lt" | "lte", T>> & { readonly in: readonly T[] };
type Filter<T, More = unknown> = T | null | AtLeastOne<Range<T> & More>;
/** Finds records without a value. Blank text and an empty list count as empty. */
type Empty = { readonly empty: true };
/** Finds text anywhere in the field. Ignores case for the letters A to Z. */
type Contains = { readonly contains: string };

type Comparable<F extends Fields> = { readonly [K in Plain<F>]: ValueOf<F[K]> } & {
  readonly [K in References<F>]: string;
};

/** What a list can filter by. `Details` holds what every row has besides its fields. */
export type Where<F extends Fields, Details> = {
  readonly [K in keyof Details]?: Filter<Details[K]>;
} & {
  readonly [K in keyof Comparable<F>]?: Filter<
    Comparable<F>[K],
    K extends Keys<F, "text"> ? Contains & Empty : Empty
  >;
} & {
  readonly [K in Exclude<keyof F, keyof Comparable<F>>]?: Empty;
};
