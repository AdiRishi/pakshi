import type { Field, Fields, RichText, Value, Values } from "./types.js";

type Block<Variants extends Readonly<Record<string, Fields>>, Draft extends boolean> = {
  [Kind in keyof Variants]: {
    /** Published collections give each block an ID, as Studio does. Send it back when you edit one. */
    readonly id?: string;
    readonly type: Kind;
    readonly data: DataOf<Variants[Kind], Draft>;
  };
}[keyof Variants];

/** The value the SDK accepts and returns for a field. */
export type ValueOf<
  F extends { readonly type: string },
  Draft extends boolean = false,
> = F extends {
  type: "integer" | "number" | "money";
}
  ? number
  : F extends { type: "boolean" }
    ? boolean
    : F extends { type: "datetime" }
      ? Date
      : F extends { type: "select"; options: readonly (infer Choice)[] }
        ? Choice
        : F extends { type: "richText" }
          ? RichText
          : F extends { type: "list"; of: infer Item extends { readonly type: string } }
            ? readonly ValueOf<Item>[]
            : F extends { type: "group"; fields: infer Members extends Fields }
              ? DataOf<Members, Draft>
              : F extends { type: "blocks"; blocks: infer Variants extends Record<string, Fields> }
                ? readonly Block<Variants, Draft>[]
                : F extends { type: "reference"; many: true }
                  ? readonly string[]
                  : string;

export type Keys<F extends Fields, Kind extends Field["type"]> = {
  [K in keyof F & string]: F[K]["type"] extends Kind ? K : never;
}[keyof F & string];

export type References<F extends Fields> = Keys<F, "reference">;

export type RequiredKeys<F extends Fields> = {
  [K in keyof F]: F[K] extends { required: true } ? K : never;
}[keyof F];

/** Required fields that a new record cannot leave to a default. */
export type NeededKeys<F extends Fields> = {
  [K in RequiredKeys<F>]: F[K] extends { readonly default: Value } ? never : K;
}[RequiredKeys<F>];

type Present<F extends Fields, Draft extends boolean> = Draft extends true
  ? never
  : RequiredKeys<F>;

/** Every field except references, which each caller exposes in its own way. */
export type DataOf<F extends Fields, Draft extends boolean = false> = {
  readonly [K in Exclude<Present<F, Draft>, References<F>>]: ValueOf<F[K], Draft>;
} & {
  readonly [K in Exclude<keyof F, Present<F, Draft> | References<F>>]?: ValueOf<F[K], Draft>;
};

export type AtLeastOne<T> = { [K in keyof T]-?: Required<Pick<T, K>> & Partial<T> }[keyof T];

/** The value of a field as JSON, so a `datetime` is ISO 8601 text. */
export type JsonOf<F extends Field> = F extends { type: "datetime" }
  ? string
  : F extends { type: "list"; of: { type: "datetime" } }
    ? readonly string[]
    : F extends { type: "group" | "blocks" }
      ? Values[string]
      : ValueOf<F>;

/** What staff filled in, once the Runtime has checked it against the fields. */
export type Filled<F extends Fields> = string extends keyof F
  ? Values
  : { readonly [K in RequiredKeys<F>]: JsonOf<F[K]> } & {
      readonly [K in Exclude<keyof F, RequiredKeys<F>>]?: JsonOf<F[K]> | null;
    };
