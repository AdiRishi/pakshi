import type {
  Field,
  Fields,
  GroupField,
  ListField,
  New,
  Problem,
  Simplify,
} from "@repo/module/site";

/** Anything at all, so that something else than a field gets a sentence of ours. */
interface WrittenField {
  toString(): string;
}
/** What somebody wrote between the brackets of `input`, before it is known to be fields. */
export interface WrittenInput {
  readonly [name: string]: WrittenField;
}

/** The kinds that need a collection around them. */
type OnlyInCollections =
  | "slug"
  | "privateLink"
  | "link"
  | "richText"
  | "blocks"
  | "transcript"
  | "price";

export type InputProblems<I> = {
  readonly [K in keyof I]: I[K] extends { readonly kind: infer Kind }
    ? Kind extends OnlyInCollections
      ? Problem<"A page can't pass this kind of field. For a slug, a token or a longer text write field.text().">
      : I[K]
    : Problem<'Describe the input with field, as in { email: field.text({ format: "email" }) }. The same fields describe collections.'>;
};
/** The browser sends the input of a query in its address, which has no place for a file. */
export type FileProblems<I> = {
  readonly [K in keyof I]: Extract<I[K], { readonly kind: "file" | "image" }> extends never
    ? unknown
    : Problem<"A query takes no file. Use an action.">;
};
export type FieldsOf<I> = I extends Fields ? I : {};

/** A file is still on its way: a collection saves it, and then it has an address. */
type Given<X> = X extends { readonly kind: "file" | "image" }
  ? File
  : X extends ListField<infer F>
    ? readonly ({ readonly id: string } & InputOf<F>)[]
    : X extends GroupField<infer F>
      ? InputOf<F>
      : X extends Field<infer Kind, infer V, infer Input>
        ? Kind extends "select"
          ? Input
          : V
        : never;

/** What `run` gets: every field is there, and one that nobody filled in is `null`. */
export type InputOf<F extends Fields> = {
  readonly [K in keyof F]:
    | Given<F[K]>
    | (F[K] extends { optional: true } ? (F[K] extends { kind: "list" } ? never : null) : never);
};

/** What a page passes. A file is one that the visitor chose. */
export type Passed<F extends Fields> = Simplify<{
  readonly [K in keyof New<F>]: F[K & keyof F] extends { readonly kind: "file" | "image" }
    ? File | (F[K & keyof F] extends { optional: true } ? null : never)
    : New<F>[K];
}>;

export type Args<Input> = {} extends Input ? [input?: Input] : [input: Input];
