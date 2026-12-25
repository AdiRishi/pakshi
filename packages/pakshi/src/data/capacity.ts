import type { Problem } from "../advice.ts";
import type { NumberName, PerName } from "./collections.ts";
import type { KeyFields } from "./entries.ts";
import type { Simplify, Where } from "./field-values.ts";
import type { Fields, ReferenceField } from "./fields.ts";

type OneReference<F extends Fields> = {
  [K in keyof F]: F[K] extends ReferenceField<any, false, false> ? K : never;
}[keyof F];
export interface CapacityRule {
  readonly max?: number | { readonly [reference: string]: string };
  readonly per?: readonly string[];
  readonly during?: readonly [from: string, until: string];
  readonly counts?: string;
  readonly when?: object;
}
export type CapacityProblems<F extends Fields, Q extends CapacityRule> = {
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
  readonly per?: readonly PerName<F>[];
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
  ]: Problem<`capacity has no option "${K & string}". It has max, per, during, counts and when.`>;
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
export type PlaceOf<F extends Fields, Q> = Q extends readonly (infer One)[]
  ? Simplify<All<One extends unknown ? { of: PlaceOfOne<F, One> } : never>>
  : PlaceOfOne<F, Q>;
export type CountsOf<Q> = Q extends readonly (infer One)[]
  ? One extends { counts: infer N }
    ? N
    : never
  : never;
export type All<U> = (U extends { of: infer P } ? (x: P) => void : never) extends (
  x: infer R,
) => void
  ? R
  : never;
type PlaceOfOne<F extends Fields, Q> = Simplify<
  {
    readonly [
      K in (Q extends { max: infer X } ? (X extends number ? never : keyof X) : never) & string
    ]: string;
  } & (Q extends { per: readonly (infer N)[] } ? KeyFields<F, false, N & string> : unknown) &
    (Q extends { during: readonly (infer N)[] } ? KeyFields<F, false, N & string> : unknown)
>;
