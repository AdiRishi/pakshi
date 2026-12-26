import type { Problem } from "./advice.ts";
import type { BlocksField, Field, Fields, GroupField, ListField } from "./fields.ts";

export type Simplify<T> = { [K in keyof T]: T[K] } & {};

type ValueOf<X, P extends boolean> =
  X extends ListField<infer F, any, any>
    ? readonly Simplify<{ readonly id: string } & Read<F, P>>[]
    : X extends GroupField<infer F, any, any>
      ? Read<F, P>
      : X extends BlocksField<infer B, any, any>
        ? readonly {
            [K in keyof B]: Simplify<{ readonly id: string; readonly type: K } & Read<B[K], P>>;
          }[keyof B][]
        : X extends Field<any, infer V, any, any, any, any>
          ? V
          : never;

/** What a page gets for each part inside a text. Plain values, so that it can go to the browser. */
export type BlockValues<B extends Record<string, Fields>> = {
  readonly [K in keyof B]: Simplify<{ readonly id: string } & Read<B[K], false>>;
};

/** A transcript is long, so only `get` brings it. */
type Long<X, Whole, K> = Whole extends true ? K : X extends { kind: "transcript" } ? never : K;

/** What your code reads. `P` is true after `withPrivate: true`. */
export type Read<F extends Fields, P extends boolean, Whole extends boolean = true> = Simplify<{
  readonly [
    K in keyof F as F[K] extends { private: true }
      ? P extends true
        ? Long<F[K], Whole, K>
        : never
      : Long<F[K], Whole, K>
  ]: ValueOf<F[K], P> | (F[K] extends { optional: true } ? Empty<F[K]> : never);
}>;
/**
 * The same for what somebody fills in for a button or a workflow. A price there isn't read in one
 * currency: it has every amount, as `create` takes it.
 */
export type Filled<F extends Fields> = Read<WithWholePrices<F>, true>;
type WithWholePrices<F extends Fields> = {
  readonly [K in keyof F]: F[K] extends Field<"price", any, infer All, infer O, any, any, any, any>
    ? Field<"prices", All, All, O, false, false>
    : F[K] extends ListField<infer Inside, infer O, infer P>
      ? ListField<WithWholePrices<Inside>, O, P>
      : F[K] extends GroupField<infer Inside, infer O, infer P>
        ? GroupField<WithWholePrices<Inside>, O, P>
        : F[K];
};
/** A list without items is an empty list, so only other fields can be `null`. */
type Empty<X> = X extends { kind: "list" | "blocks" } ? never : null;

type InputOf<X, InTest extends boolean = false> =
  X extends ListField<infer F, any, any>
    ? readonly Simplify<{ readonly id?: string } & New<F, InTest>>[]
    : X extends GroupField<infer F, any, any>
      ? New<F, InTest>
      : X extends BlocksField<infer B, any, any>
        ? readonly BlockInput<B, InTest>[]
        : X extends Field<any, any, infer V, any, any, any>
          ? V | (InTest extends true ? TextInTest<X> : NotAString<X>)
          : never;
/** Nothing has this type. It is what the compiler says about a text in the place of a formatted one. */
type NotAString<X> = X extends { kind: "richText" }
  ? Problem<"Write formatted text with markdown() or html().">
  : never;
type BlockInput<B extends Record<string, Fields>, InTest extends boolean> = {
  [K in keyof B]: Simplify<{ readonly id?: string; readonly type: K } & New<B[K], InTest>>;
}[keyof B];
/** A test writes the paragraphs of a formatted text as they are, with blocks between them. */
type TextInTest<X> = X extends {
  kind: "richText";
  blocks: infer B extends Record<string, Fields>;
}
  ? string | readonly (string | BlockInput<B, true>)[]
  : never;

type Needed<F extends Fields> = {
  [K in keyof F]: F[K] extends { optional: true }
    ? never
    : F[K] extends { hasDefault: true }
      ? never
      : K;
}[keyof F];

/** What your code writes. A test can also write the blocks of a formatted text. */
export type New<F extends Fields, InTest extends boolean = false> = Simplify<
  { readonly [K in Needed<F>]: InputOf<F[K], InTest> } & {
    readonly [K in Exclude<keyof F, Needed<F>>]?:
      | InputOf<F[K], InTest>
      | (F[K] extends { optional: true } ? null : never);
  }
>;

/** What code writes into a draft. It may be unfinished, and `null` clears a field. */
export type DraftValues<F extends Fields> = {
  readonly [K in keyof F]?: InputOf<F[K]> | null;
};

/** `{ add: -2 }` changes the stored number in one step, so people who save at once all count. */
export type Changes<F extends Fields> = {
  readonly [K in keyof F]?:
    | InputOf<F[K]>
    | (F[K]["kind"] extends "number" ? { readonly add: number } : never)
    | (F[K] extends { optional: true } ? null : never);
};

/** At least one of them, because a filter that compares with nothing would match everything. */
type AnyOf<T> = { [K in keyof T]-?: Required<Pick<T, K>> & T }[keyof T];
export type Ordered<V> = AnyOf<{
  readonly gt?: V;
  readonly gte?: V;
  readonly lt?: V;
  readonly lte?: V;
}>;
type Letters = AnyOf<{
  /**
   * Finds these letters anywhere in the text. It takes A to Z as the same as a to z. Every other
   * letter has to be the same, also an accent: "école" finds neither "École" nor "ecole".
   */
  readonly contains?: string;
  /** The same at the start of the text. */
  readonly startsWith?: string;
}>;
type Test<V> = V | { readonly not: V } | { readonly in: readonly V[] };
export type Filter<X> =
  X extends Field<infer K, infer V, any, infer O, any, any>
    ? | (K extends "text" | "slug" | "date" ? Test<string> | Ordered<string> | Letters : never)
      | (K extends "time" ? Test<string> | Ordered<string> : never)
      | (K extends "number" ? Test<number> | Ordered<number> : never)
      | (K extends "datetime" ? Ordered<Date> : never)
      | (K extends "money" ? Ordered<V> : never)
      | (K extends "boolean" ? boolean : never)
      | (K extends "select"
          ? [V] extends [readonly (infer T)[]]
            ? { readonly has: T }
            : Test<V>
          : never)
      | (K extends "reference"
          ? [V] extends [readonly string[]]
            ? { readonly has: string }
            : Test<string>
          : never)
      | (K extends "account" ? Test<string> : never)
      | (O extends true ? null | { readonly not: null } : never)
    : never;

type Filterable =
  | "text"
  | "slug"
  | "date"
  | "time"
  | "number"
  | "datetime"
  | "boolean"
  | "select"
  | "reference"
  | "account"
  | "money";
/** Every line must match. Leave a line out to match all. `undefined` is an error. */
export type Where<F extends Fields> = {
  readonly [K in keyof F as F[K]["kind"] extends Filterable ? K : never]?: Filter<F[K]>;
};

export type Without<K, Names extends PropertyKey> = K extends unknown
  ? Simplify<Omit<K, Names>>
  : never;
