import type { Problem, Say, Unavailable } from "../advice.ts";
import type { NumberName, OwnedName, PerName } from "./collections.ts";
import type { KeyFields } from "./entries.ts";
import type { Simplify, Where } from "./field-values.ts";
import type { Fields, ReferenceField } from "./fields.ts";

type OneReference<F extends Fields> = {
  [K in keyof F]: F[K] extends ReferenceField<any, false, false> ? K : never;
}[keyof F];
export interface CapacityRule {
  readonly name?: string;
  readonly max?: number | { readonly [reference: string]: string };
  readonly per?: readonly string[];
  readonly during?: readonly [from: string, until: string];
  readonly counts?: string;
  readonly when?: object;
}
/** What is wrong with one rule, or with each one in a list. */
export type CapacityProblems<F extends Fields, Q, O> = Q extends readonly CapacityRule[]
  ? { readonly [I in keyof Q]: Q[I] extends CapacityRule ? RuleProblems<F, Q[I], O> : unknown }
  : Q extends CapacityRule
    ? RuleProblems<F, Q, O>
    : never;
type RuleProblems<F extends Fields, Q extends CapacityRule, O> = {
  readonly name?: string;
  readonly max: Q["max"] extends number
    ? unknown
    : [keyof Q["max"]] extends [never]
      ? Problem<'max needs a number, or a reference and a number there, as in { classId: "places" }.'>
      : IsUnion<keyof Q["max"]> extends true
        ? Problem<"Name one reference in max.">
        : {
            readonly [K in keyof Q["max"]]: K extends OneReference<F>
              ? unknown
              : Problem<`"${K & string}" isn't a required reference in this collection.`>;
          };
  readonly per?: readonly (PerName<F> | OwnedName<O>)[];
  readonly during?: Q["during"] extends readonly [infer A, infer B]
    ? [A] extends [B]
      ? Problem<"during needs two different fields: when it starts and when it ends.">
      : A extends Moment<F, "date">
        ? B extends Moment<F, "date">
          ? unknown
          : Problem<"during needs two dates or two times that every record has.">
        : A extends Moment<F, "datetime">
          ? B extends Moment<F, "datetime">
            ? unknown
            : Problem<"during needs two dates or two times that every record has.">
          : Problem<"during needs two dates or two times that every record has.">
    : unknown;
  readonly counts?: [Q["counts"]] extends [NumberName<F> | undefined]
    ? unknown
    : Problem<`"${Q["counts"] & string}" isn't a required whole number in this collection.`>;
  readonly when?: Where<F>;
} & {
  readonly [
    K in Exclude<keyof Q, keyof CapacityRule>
  ]: Problem<`capacity has no option "${K & string}". It has name, max, per, during, counts and when.`>;
};
type Moment<F extends Fields, Kind extends string> = {
  [K in keyof F]: F[K] extends { kind: Kind; optional: false } ? K : never;
}[keyof F];
export type IsUnion<T, U = T> = [T] extends [never]
  ? false
  : T extends unknown
    ? [U] extends [T]
      ? false
      : true
    : never;
/** The fields that say which places are meant: `{ classId }`, or `{ dormId, arrives, leaves }`. */
export type PlaceOf<F extends Fields, Q, O> = Q extends readonly (infer One)[]
  ? Simplify<All<One extends unknown ? { of: PlaceOfOne<F, One, O> } : never>>
  : PlaceOfOne<F, Q, O>;
type OneRule<Q> = Q extends readonly (infer One)[] ? One : Q;
type CountsOf<Q> = Q extends readonly (infer One)[]
  ? One extends { counts: infer N }
    ? N
    : never
  : never;
type All<U> = (U extends { of: infer P } ? (x: P) => void : never) extends (x: infer R) => void
  ? R
  : never;
type PlaceOfOne<F extends Fields, Q, O> = Simplify<
  {
    readonly [
      K in (Q extends { max: infer X } ? (X extends number ? never : keyof X) : never) & string
    ]: string;
  } & (Q extends { per: readonly (infer N)[] } ? KeyFields<F, O, N & string> : unknown) &
    (Q extends { during: readonly (infer N)[] } ? KeyFields<F, O, N & string> : unknown)
>;

type NamesOf<Q> =
  OneRule<Q> extends infer One ? (One extends { name: infer N extends string } ? N : never) : never;
/** What is left by all rules together. */
type LeftOfAll<F extends Fields, Q, O> =
  IsUnion<CountsOf<Q>> extends true
    ? unknown
    : [keyof PlaceOf<F, Q, O>] extends [never]
      ? () => Promise<number>
      : (which: PlaceOf<F, Q, O>) => Promise<number>;
/** What is left by one rule, by its name. */
type LeftOfOne<F extends Fields, Q, O> = <const N extends NamesOf<Q>>(
  rule: N,
  ...which: keyof PlaceOfOne<F, Extract<OneRule<Q>, { name: N }>, O> extends never
    ? []
    : [which: PlaceOfOne<F, Extract<OneRule<Q>, { name: N }>, O>]
) => Promise<number>;

export type Left<F extends Fields, Q, O> = Q extends { max: any } | readonly { max: any }[]
  ? [NamesOf<Q>] extends [never]
    ? IsUnion<CountsOf<Q>> extends true
      ? Unavailable<Say<"mixedCounts">>
      : LeftOfAll<F, Q, O>
    : LeftOfAll<F, Q, O> & LeftOfOne<F, Q, O>
  : Unavailable<Say<"noCapacity">>;
