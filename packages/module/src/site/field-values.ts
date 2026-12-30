import type { Problem } from "./advice.ts";
import type { BlocksField, Field, Fields, GroupField, ListField } from "./fields.ts";
import type { Currency, Money } from "./money.ts";
import type { RichTextValue } from "./values.ts";

export type Simplify<T> = { [K in keyof T]: T[K] } & {};

type InputKinds = {
  input: "price" | "select";
  workflow: "price" | "select" | "address";
};

type Source = keyof InputKinds | "saved" | "draft" | "event" | "snapshot";

type Historical<X, V, From extends Source> = X extends { kind: "price" }
  ? From extends "event"
    ? { readonly [C in Currency]?: Money<C> }
    : Money
  : X extends { kind: "amount" }
    ? Money
    : V;

type SavedValue<X, V, From extends Source> = X extends {
  kind: "richText";
  blocks: infer B extends Record<string, Fields>;
}
  ? RichTextValue<BlockValues<B, From>>
  : X extends { kind: "transcript"; from: infer Name }
    ? [Name] extends [never]
      ? V
      : V | null
    : From extends "event" | "snapshot"
      ? Historical<X, V, From>
      : V;

type ValueOf<X, P extends boolean, From extends Source> =
  X extends ListField<infer F>
    ? readonly Simplify<{ readonly id: string } & Values<F, P, From>>[]
    : X extends GroupField<infer F>
      ? Values<F, P, From>
      : X extends BlocksField<infer B>
        ? readonly {
            [K in keyof B]: Simplify<
              { readonly id: string; readonly type: K } & Values<B[K], P, From>
            >;
          }[keyof B][]
        : X extends Field<infer Kind, infer V, infer Input>
          ? From extends keyof InputKinds
            ? Kind extends InputKinds[From]
              ? Input
              : V
            : SavedValue<X, V, From>
          : never;

/** What a page gets for each part inside a text. Plain values, so that it can go to the browser. */
export type RenderedBlock<Values> = Simplify<{ readonly id: string } & Values>;

export type BlockValues<B extends Record<string, Fields>, From extends Source = "saved"> = {
  readonly [K in keyof B]: RenderedBlock<Values<B[K], false, From>>;
};

/** Lists omit top-level transcripts. Nested values stay whole. */
type Long<X, Whole, K> = Whole extends true ? K : X extends { kind: "transcript" } ? never : K;

/** What your code reads. `P` is true after `withPrivate: true`. */
export type Read<F extends Fields, P extends boolean, Whole extends boolean = true> = Values<
  F,
  P,
  "saved",
  Whole
>;
/** A draft can be unfinished inside a group, a list item or a block. */
export type DraftRead<F extends Fields, P extends boolean, Whole extends boolean = true> = Values<
  F,
  P,
  "draft",
  Whole
>;
/** Custom events keep the entire price map. A record in a built-in event has one amount. */
export type EventFields<F extends Fields> = Values<F, true, "event">;
export type Snapshot<F extends Fields, P extends boolean> = Values<F, P, "snapshot">;
/** Checked inputs have current choices and the full price in each currency. */
export type Filled<F extends Fields> = Values<F, true, "input">;

/** A workflow receives the address as entered, before the Runtime formats it. */
export type WorkflowValues<F extends Fields> = Values<F, true, "workflow">;

type Values<
  F extends Fields,
  P extends boolean,
  From extends Source,
  Whole extends boolean = true,
> = Simplify<{
  readonly [
    K in keyof F as F[K] extends { private: true }
      ? P extends true
        ? Long<F[K], Whole, K>
        : never
      : Long<F[K], Whole, K>
  ]: ValueOf<F[K], P, From> | Empty<F[K], From>;
}>;

/** A draft has no generated slug yet. Required groups and multiple choices have empty values. */
type DraftEmpty<X> = X extends { kind: "slug" }
  ? null
  : X extends
        | { kind: "group" }
        | { hasDefault: true }
        | Field<"select" | "reference", readonly string[], unknown>
    ? never
    : null;

type Empty<X, From extends Source> = X extends { kind: "list" | "blocks" }
  ? never
  : X extends { optional: true }
    ? null
    : From extends "draft"
      ? DraftEmpty<X>
      : never;

type Use = "write" | "test" | "report" | "edit" | "draft";
type EditInput<Kind, Input> = Kind extends "amount"
  ? Money
  : Kind extends "select"
    ? Input extends readonly (infer T)[]
      ? readonly Choice<T, true>[]
      : Choice<Input, true>
    : Input;

type FieldInput<X, For extends Use, Kind, Input> = For extends "edit"
  ? EditInput<Kind, Input>
  : [For, Kind] extends ["draft", "richText"]
    ? Input | SavedValue<X, Input, "draft">
    : Input;

type InputOf<X, For extends Use = "write"> =
  X extends ListField<infer F>
    ? readonly Simplify<{ readonly id?: string } & Inputs<F, For>>[]
    : X extends GroupField<infer F>
      ? Inputs<F, For>
      : X extends BlocksField<infer B>
        ? readonly BlockInput<B, For>[]
        : X extends Field<infer Kind, infer V, infer Input>
          ? [For, Kind] extends ["report", "select"]
            ? V
            : FieldInput<X, For, Kind, Input> | (For extends "test" ? TextInTest<X> : NotAString<X>)
          : never;
/** Nothing has this type. It is what the compiler says about a text in the place of a formatted one. */
type NotAString<X> = X extends { kind: "richText" }
  ? Problem<"Write formatted text with markdown() or html().">
  : never;
type BlockInput<B extends Record<string, Fields>, For extends Use> = {
  [K in keyof B]: Simplify<{ readonly id?: string; readonly type: K } & Inputs<B[K], For>>;
}[keyof B];
/** A test writes the paragraphs of a formatted text as they are, with blocks between them. */
type TextInTest<X> = X extends {
  kind: "richText";
  blocks: infer B extends Record<string, Fields>;
}
  ? string | readonly (string | BlockInput<B, "test">)[]
  : never;

type Needed<F extends Fields> = {
  [K in keyof F]: F[K] extends { optional: true }
    ? never
    : F[K] extends { hasDefault: true }
      ? never
      : K;
}[keyof F];

/** What your code writes. A test can also write the blocks of a formatted text. */
export type New<F extends Fields, InTest extends boolean = false> = Inputs<
  F,
  InTest extends true ? "test" : "write"
>;
/** A report can display choices that are no longer available. */
export type ReportRow<F extends Fields> = Inputs<F, "report">;
type Inputs<F extends Fields, For extends Use> = For extends "draft"
  ? DraftValues<F>
  : Simplify<
      { readonly [K in Needed<F>]: InputOf<F[K], For> } & {
        readonly [K in Exclude<keyof F, Needed<F>>]?:
          | InputOf<F[K], For>
          | (F[K] extends { optional: true } ? null : never);
      }
    >;

/** What code writes into a draft. It may be unfinished, and `null` clears a field. */
export type DraftValues<F extends Fields> = {
  readonly [K in keyof F]?: InputOf<F[K], "draft"> | null;
};

/** `{ add: -2 }` changes the stored number in one step, so people who save at once all count. */
export type Changes<F extends Fields, For extends "write" | "edit" = "write"> = {
  readonly [K in keyof F]?:
    | InputOf<F[K], For>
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
   * Finds these letters anywhere in the text. "ECOLE" finds "École", and "strasse" finds
   * "Straße". Hindi and Arabic vowel signs still have to match.
   */
  readonly contains?: string;
  /** The same at the start of the text. */
  readonly startsWith?: string;
}>;
type Test<V> = V | { readonly not: V } | { readonly in: readonly V[] };
/** Keep editor suggestions for current options when looking up earlier values. */
export type Choice<T, Saved extends boolean> = Saved extends true ? T | (string & {}) : T;
export type Filter<X, Saved extends boolean = false> =
  X extends Field<infer K, infer V, infer Input, infer O>
    ? | (K extends "text" | "slug" | "date" ? Test<string> | Ordered<string> | Letters : never)
      | (K extends "time" ? Test<string> | Ordered<string> : never)
      | (K extends "number" ? Test<number> | Ordered<number> : never)
      | (K extends "datetime" ? Ordered<Date> : never)
      | (K extends "money" ? Ordered<V> : never)
      | (K extends "boolean" ? boolean : never)
      | (K extends "select"
          ? [Input] extends [readonly (infer T)[]]
            ? { readonly has: Choice<T, Saved> }
            : Test<Choice<Input, Saved>>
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
export type Where<F extends Fields, Saved extends boolean = false> = {
  readonly [K in keyof F as F[K]["kind"] extends Filterable ? K : never]?: Filter<F[K], Saved>;
};

export type Without<K, Names extends PropertyKey> = K extends unknown
  ? Simplify<Omit<K, Names>>
  : never;
