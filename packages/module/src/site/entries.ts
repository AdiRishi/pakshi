import type { Problem } from "./advice.ts";
import type { Collection, Collections, Scalar } from "./collections.ts";
import type { Without } from "./field-values.ts";
import type { New, Read, Simplify, Where } from "./field-values.ts";
import type { Field, Fields, ReferenceField } from "./fields.ts";
import type { ImageValue } from "./values.ts";

type Saved = {
  readonly id: string;
  /** Changes on every save. `{ if: { version } }` refuses a change to anything newer. */
  readonly version: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
};
type Paid = {
  /** The payment that created it, or `null`. Pakshi fills it in. */
  readonly paymentId: string | null;
};
type Published<Language> = {
  readonly id: string;
  readonly publishedAt: Date;
  /** The languages in which it is published. */
  readonly languages: readonly Language[];
};
export type OnPage = {
  /** The full address of its page, from `path`. */
  readonly url: string;
  /** What search engines and social media show. Pass it to `seoHead` from `pakshi/react`. */
  readonly seo: Seo;
};
/** Staff can fill it in under every entry with a page. What they leave empty comes from its first text and picture. */
export interface Seo {
  readonly title: string;
  readonly description: string;
  readonly image: ImageValue | null;
  readonly url: string;
  /** The same page in the other languages in which it is published. */
  readonly languages: readonly { readonly language: string; readonly url: string }[];
}
type OwnedBy<O, Kept> = O extends true
  ? {
      /** `null` once the account was deleted, in a collection that keeps its records then. */
      readonly accountId: Kept extends true ? string | null : string;
    }
  : unknown;

/**
 * A page reads a single before staff have published it. A field with a default has that until then,
 * and every other one is `null`, also one that staff must fill in.
 */
type BeforeStaffWrite<F extends Fields, Values> = {
  readonly [K in keyof Values]: K extends keyof F
    ? F[K] extends { hasDefault: true }
      ? Values[K]
      : Values[K] | null
    : Values[K];
};

/** One entry or record as your code reads it. */
export type ReadOne<C, P extends boolean, Language = string, Whole extends boolean = true> =
  C extends Collection<infer M, infer F, any, infer O, any, any, infer G, infer Kept>
    ? Simplify<
        (M extends "content" | "single"
          ? Published<Language> & (true extends G ? OnPage : unknown)
          : Saved & OwnedBy<O, Kept> & (M extends "records" ? Paid : unknown)) &
          (M extends "single" ? BeforeStaffWrite<F, Read<F, P, Whole>> : Read<F, P, Whole>)
      >
    : never;

type Range<V> = { readonly gt?: V; readonly gte?: V; readonly lt?: V; readonly lte?: V };
type OneOf = string | { readonly in: readonly string[] } | { readonly not: string };
type SystemWhere<M, O> = M extends "content" | "single"
  ? { readonly id?: OneOf; readonly publishedAt?: Range<Date> }
  : {
      readonly id?: OneOf;
      readonly version?: string;
      readonly createdAt?: Range<Date>;
      readonly updatedAt?: Range<Date>;
    } & (M extends "records"
      ? { readonly paymentId?: OneOf | null | { readonly not: null } }
      : unknown) &
      (O extends true ? { readonly accountId?: OneOf | null | { readonly not: null } } : unknown);
export type WhereOf<C> =
  C extends Collection<infer M, infer F, any, infer O>
    ? Where<F> & SystemWhere<M, O> & NoPrices<F>
    : never;
/** Says what is wrong with a filter. A forgotten value would otherwise match every record. */
export type Checked<W, Allowed> = {
  readonly [K in keyof W]: K extends keyof Allowed
    ? {} extends Pick<W, K>
      ? W[K]
      : undefined extends W[K]
        ? Problem<`${K & string} may be undefined, and that would match everything. Check it first.`>
        : W[K]
    : `${K & string}Id` extends keyof Allowed
      ? Problem<`Filter by ${K & string}Id.`>
      : Problem<`There is no "${K & string}" to filter by.`>;
};
/** A price sorts by its amount in the `currency` of the read. */
type Prices<F extends Fields> = {
  [K in keyof F]: F[K]["kind"] extends "price" ? K : never;
}[keyof F];
/**
 * What somebody may try to filter by and can't. Each has its sentence, because a name that a filter
 * doesn't know is otherwise answered with the whole type of the filter.
 */
type NoPrices<F extends Fields> = {
  readonly [
    K in Prices<F>
  ]?: Problem<`A price has an amount for each currency, so nothing filters by ${K & string}. Sort by it with orderBy and currency, or filter in your code.`>;
} & {
  readonly [
    K in keyof F as F[K] extends { kind: "amount" } ? K : never
  ]?: Problem<`${K & string} can be in several currencies, and an amount in one is neither more nor less than one in another. Filter in your code.`>;
} & {
  readonly [
    K in keyof F as F[K] extends { kind: "group" | "address" | "json" } ? K : never
  ]?: Problem<`Nothing filters by what is inside ${K & string}. Put what you filter by into a field of its own.`>;
} & {
  readonly [
    K in keyof F & string as F[K] extends { kind: "reference" | "account" }
      ? K extends `${infer Name}Ids`
        ? `${Name}s`
        : K extends `${infer Name}Id`
          ? Name
          : never
      : never
  ]?: Problem<`Filter by ${K}.`>;
};
export type OrderOf<C> =
  C extends Collection<infer M, infer F, any, any>
    ? {
        readonly [
          K in
            | Scalar<F>
            | Prices<F>
            | (M extends "content" | "single" ? "publishedAt" : "createdAt" | "updatedAt")
        ]?: "asc" | "desc";
      } & {
        readonly [
          K in keyof F as F[K] extends { kind: "amount" } ? K : never
        ]?: Problem<`${K & string} can be in several currencies, and an amount in one is neither more nor less than one in another. Sort in your code.`>;
      }
    : never;

/** What finds exactly one: its ID, a slug, a private link's token, or the fields of a `unique` rule. */
export type KeyOf<C> =
  C extends Collection<any, infer F, infer U, infer O>
    ? | { readonly id: string }
      | {
          [K in keyof F]: F[K] extends Field<"slug" | "privateLink", any, any, any, any, any>
            ? { readonly [Q in K]: string }
            : never;
        }[keyof F]
      | {
          [I in keyof U]: U[I] extends readonly string[]
            ? KeyFields<F, O, U[I][number]>
            : KeyFields<F, O, U[I] & string>;
        }[number]
    : never;
/** The keys of the `unique` rules. A private link finds a record, and never makes one. */
type RuleOf<C> =
  C extends Collection<any, infer F, infer U, infer O>
    ? {
        [I in keyof U]: U[I] extends readonly string[]
          ? KeyFields<F, O, U[I][number]>
          : KeyFields<F, O, U[I] & string>;
      }[number]
    : never;
export type UpsertKey<C, Mine> = Mine extends true ? Without<RuleOf<C>, "accountId"> : RuleOf<C>;
/** The fields of one rule and nothing else. */
export type ExactKey<K, Rule> = Rule extends unknown
  ? K extends Rule
    ? Exclude<keyof K, keyof Rule> extends never
      ? unknown
      : {
          readonly [
            X in Exclude<keyof K, keyof Rule>
          ]: Problem<`"${X & string}" isn't part of a unique rule, so it can't be in the key.`>;
        }
    : never
  : never;
export type KeyFields<F extends Fields, O, Names extends string> = Simplify<
  {
    readonly [K in Names & keyof F]: NonNullable<New<Pick<F, K>>[K & keyof New<Pick<F, K>>]>;
  } & ("accountId" extends Names
    ? O extends true
      ? { readonly accountId: string }
      : unknown
    : unknown)
>;

/** `roomId` can bring `room`, and `authorIds` can bring `authors`. */
export type Included<D extends Collections, C, Account, Language> =
  C extends Collection<any, infer F, any, infer O>
    ? {
        readonly [
          K in keyof F as F[K] extends ReferenceField<any, infer Many, any>
            ? K extends `${infer Name}Id`
              ? Many extends true
                ? never
                : Name
              : K extends `${infer Name}Ids`
                ? `${Name}s`
                : never
            : never
        ]: F[K] extends ReferenceField<infer To, infer Many, any>
          ? Many extends true
            ? readonly ReadOne<D[To], false, Language, false>[]
            : ReadOne<D[To], false, Language, false> | null
          : never;
      } & {
        readonly [
          K in keyof F as F[K] extends { kind: "account" }
            ? K extends `${infer Name}Id`
              ? Name
              : never
            : never
        ]: Person | null;
      } & (O extends true ? { readonly account: Account | null } : unknown)
    : never;
/** Who a `field.account()` names. Their other details stay with the account. */
export interface Person {
  readonly id: string;
  readonly name: string | null;
}
