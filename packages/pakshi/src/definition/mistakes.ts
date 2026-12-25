import type { OwnName } from "@repo/definition";

import type { Problem } from "../advice.ts";
import type { Collection } from "../data/collections.ts";
import type { Fields, ReferenceField } from "../data/fields.ts";
import type { Account } from "../features/accounts.ts";
import type { ProductBase } from "../features/shop.ts";
import type { Extension, PaymentProvider, SiteDefinition } from "./site-definition.ts";

type UnknownKeys<S> = {
  [
    K in Exclude<keyof S, keyof SiteDefinition>
  ]: Problem<`Pakshi has no "${K & string}". Put another author's feature in extensions.`>;
};
type UnknownOptions<S> = {
  [F in keyof S & ("accounts" | "payments" | "shop" | "pages" | "email")]: {
    [
      K in Exclude<keyof S[F], keyof NonNullable<SiteDefinition[F]>>
    ]: Problem<`${F} has no option "${K & string}".`>;
  };
};
export type FieldProblems<D, F extends Fields> = {
  [
    K in keyof F as F[K] extends ReferenceField<infer To, any, any>
      ? To extends keyof D
        ? K extends `${string}Id` | `${string}Ids`
          ? never
          : K
        : K
      : never
  ]: F[K] extends ReferenceField<infer To, any, any>
    ? To extends keyof D
      ? Problem<`Call this field ${K & string}Id. It holds an ID, and include adds ${K & string}.`>
      : Problem<`There is no collection "${To}" in data.`>
    : never;
};
/** `max` names a required number in the collection that the reference points at. */
type CapacitySourceProblems<D, F extends Fields, Q> = Q extends readonly unknown[]
  ? { readonly [I in keyof Q]: MaxProblems<D, F, Q[I]> }
  : MaxProblems<D, F, Q>;
type MaxProblems<D, F extends Fields, Q> = Q extends { max: infer X extends object }
  ? {
      readonly max: {
        [K in keyof X]: K extends keyof F
          ? F[K] extends ReferenceField<infer To, any, any>
            ? D[To & keyof D] extends Collection<any, infer T, any, any>
              ? X[K] extends keyof T
                ? T[X[K]] extends { kind: "number"; optional: false; whole: true }
                  ? unknown
                  : Problem<`"${X[K] & string}" in "${To}" isn't a required whole number.`>
                : Problem<`"${To}" has no field "${X[K] & string}".`>
              : unknown
            : unknown
          : unknown;
      };
    }
  : unknown;
/** What is said in a private video is private too. */
type FromProblems<F extends Fields> = {
  [
    K in keyof F as F[K] extends { kind: "transcript"; from: infer V extends string }
      ? [V] extends [never]
        ? never
        : V extends keyof F
          ? F[V] extends { kind: "file"; private: infer Hidden }
            ? Hidden extends true
              ? F[K] extends { private: true }
                ? never
                : K
              : never
            : K
          : K
      : never
  ]: F[K] extends { from: infer V }
    ? V extends keyof F
      ? F[V] extends { kind: "file" }
        ? Problem<`${V & string} is private, and this would show every word of it. Add private: true.`>
        : Problem<`from names the field with the video or the recording. "${V & string}" is something else.`>
      : Problem<`There is no field "${V & string}" beside this one.`>
    : never;
};
type NameProblems<Made, F extends Fields, HasPage> = {
  [
    K in keyof F as K extends OwnName<Made, HasPage> ? K : never
  ]: Problem<`Pakshi uses the name ${K & string} itself. Remove the field, or choose another name.`>;
};
type ReadOnlyProblems<Made, F extends Fields, Staff> = {
  [
    K in keyof F as Stuck<Made, F[K], Staff> extends true
      ? K
      : Inner<Made, F[K], Staff> extends never
        ? never
        : K
  ]: Stuck<Made, F[K], Staff> extends true
    ? Made extends "content" | "single"
      ? Problem<`Only staff write content, so nobody could fill in ${K & string}. Keep it in a collection made with records().`>
      : Problem<`Staff can't fill in ${K & string} when they add a record. Give it a default, optional: true, or set staff: "read".`>
    : Inner<Made, F[K], Staff>;
};
type Stuck<Made, X, Staff> = X extends { readOnly: true }
  ? Made extends "content" | "single"
    ? true
    : Staff extends "read" | "hidden"
      ? false
      : X extends { optional: true } | { hasDefault: true }
        ? false
        : true
  : false;
/** The same for what is inside a list or a block. */
type Inner<Made, X, Staff> = X extends { fields: infer G extends Fields }
  ? HasProblem<ReadOnlyProblems<Made, G, Staff> & Taken<G, "id">, "fields">
  : X extends { types: infer B extends Record<string, Fields> }
    ? HasProblem<
        {
          [
            T in keyof B as [
              keyof (ReadOnlyProblems<Made, B[T], Staff> & Taken<B[T], "id" | "type">),
            ] extends [never]
              ? never
              : T
          ]: ReadOnlyProblems<Made, B[T], Staff> & Taken<B[T], "id" | "type">;
        },
        "types"
      >
    : X extends { kind: "richText"; blocks: infer B extends Record<string, Fields> }
      ? HasProblem<
          {
            [
              T in keyof B as [
                keyof (ReadOnlyProblems<Made, B[T], Staff> & Taken<B[T], "id">),
              ] extends [never]
                ? never
                : T
            ]: ReadOnlyProblems<Made, B[T], Staff> & Taken<B[T], "id">;
          },
          "blocks"
        >
      : never;
type HasProblem<P, Where extends string> = [keyof P] extends [never]
  ? never
  : { readonly [K in Where]: P };
/** Search looks in what staff published. */
type SearchProblems<D, X> = {
  [N in keyof X]: X[N] extends readonly []
    ? Problem<"Name the fields to look in.">
    : N extends keyof D
      ? D[N] extends
          | Collection<"content", infer F, any, any>
          | Collection<"single", infer F, any, any, any, any, true>
        ? WordProblems<N, F, X[N]>
        : Problem<`Search looks in what staff publish. "${N & string}" isn't content(), or a single() with a path.`>
      : Problem<`There is no collection "${N & string}" in data.`>;
};
type WordProblems<N, F extends Fields, Names> = {
  readonly [I in keyof Names]: Names[I] extends keyof F
    ? F[Names[I]] extends { kind: "text" | "richText" | "transcript" | "list" | "blocks" }
      ? unknown
      : Problem<`Search needs words, and "${Names[I] & string}" has none.`>
    : Problem<`"${N & string}" has no field "${Names[I] & string}".`>;
};
type EmailNeeded<S> = S extends { email: object }
  ? unknown
  : S extends { accounts: object }
    ? {
        email: Problem<'accounts needs email, for sign-in codes. Add email: { from: "hello@your-domain.example" }.'>;
      }
    : S extends { data: infer D }
      ? true extends { [N in keyof D]: D[N] extends { notifies: true } ? true : false }[keyof D]
        ? {
            email: Problem<'notify sends an email. Add email: { from: "hello@your-domain.example" }.'>;
          }
        : PaymentsNeedEmail<S>
      : PaymentsNeedEmail<S>;
type PaymentsNeedEmail<S> = S extends { payments: object }
  ? {
      email: Problem<'payments needs email, for receipts. Add email: { from: "hello@your-domain.example" }.'>;
    }
  : unknown;
type MissingNeeds<S> = S extends { extensions: infer X }
  ? {
      extensions: {
        [K in keyof X]: X[K] extends Extension<any, any, infer N>
          ? Exclude<N, keyof S> extends never
            ? unknown
            : Problem<`${K & string} needs ${Exclude<N, keyof S>}. Add it to defineSite.`>
          : unknown;
      };
    }
  : unknown;
type CurrencyProblems<S> = S extends { payments: { currencies: infer P } }
  ? {
      payments: {
        currencies: {
          [C in keyof P]: P[C] extends PaymentProvider<infer Collected>
            ? C extends Collected
              ? unknown
              : Problem<`This provider doesn't collect ${C & string}.`>
            : unknown;
        };
      };
    }
  : unknown;
export type Check<S> = UnknownKeys<S> &
  MissingNeeds<S> &
  CurrencyProblems<S> &
  EmailNeeded<S> &
  (S extends { data: infer D; search: infer X } ? { search: SearchProblems<D, X> } : unknown) &
  UnknownOptions<S> &
  (S extends { shop: object }
    ? S extends { payments: object }
      ? unknown
      : {
          payments: Problem<'shop needs payments. Add payments: { currencies: { GBP: "stripe" } }.'>;
        }
    : unknown) &
  (S extends { data: infer D }
    ? { data: DataCheck<D, S extends { accounts: object } ? true : false, LanguagesOf<S>> }
    : unknown) &
  (S extends { accounts: { fields: infer F extends Fields } }
    ? { accounts: { fields: Taken<F, keyof Account> & NobodyFills<F> } }
    : unknown) &
  (S extends { shop: { fields: infer F extends Fields } }
    ? { shop: { fields: Taken<F, keyof ProductBase | OwnName<"content", true>> } }
    : unknown);
type LanguagesOf<S> = S extends { languages: readonly (infer L extends string)[] } ? L : never;
/** A default that is written by language has a text for each one. */
type DefaultProblems<F extends Fields, L extends string> = {
  [K in keyof F as MissingIn<F[K], L> extends never ? never : K]: Problem<`The default of ${K &
    string} has no text for ${MissingIn<F[K], L>}. Add it.`>;
};
type MissingIn<X, L extends string> = X extends { startsAs: infer D }
  ? [D] extends [never]
    ? never
    : D extends string
      ? never
      : Exclude<L, keyof D>
  : never;
type NobodyFills<F extends Fields> = {
  [
    K in keyof F as F[K] extends { readOnly: true; optional: false; hasDefault: false } ? K : never
  ]: Problem<`A new account has no ${K & string} yet, and visitors can't set it. Give it a default or optional: true.`>;
};
type Taken<F, Names> = {
  [
    K in keyof F as K extends Names ? K : never
  ]: Problem<`Pakshi already keeps ${K & string} here. Remove it.`>;
};
/** What must hold for the collections of a site or an extension, which doesn't know the languages. */
export type DataCheck<D, HasAccounts, L extends string = never> = {
  [N in keyof D]: D[N] extends Collection<infer M, infer F, any, infer O, infer Q, infer V, infer G>
    ? {
        fields: FieldProblems<D, F> &
          NameProblems<M, F, G> &
          FromProblems<F> &
          DefaultProblems<F, L> &
          ReadOnlyProblems<M, F, V>;
        capacity: CapacitySourceProblems<D, F, Q>;
      } & (O extends true
        ? HasAccounts extends true
          ? unknown
          : {
              owned: Problem<'owned needs accounts. Add accounts to the site, or needs: ["accounts"] to the extension.'>;
            }
        : unknown)
    : unknown;
};
