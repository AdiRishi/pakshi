import type { Problem } from "./advice.ts";
import type { Collection, Collections, Made, Rule, Scalar } from "./collections.ts";
import type { Without } from "./field-values.ts";
import type { Choice, Ordered, Read, Simplify, Snapshot, Where } from "./field-values.ts";
import type { Field, Fields, ReferenceField } from "./fields.ts";
import type { ImageValue } from "./values.ts";

type Saved = {
  readonly id: string;
  /** Changes on every save. `{ if: { version } }` refuses a change to anything newer. */
  readonly version: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
};
export type Revision = Pick<Saved, "id" | "version">;
type Paid = {
  /** The payment that created it, or `null`. Pakshi fills it in. */
  readonly paymentId: string | null;
};
type Published<Language> = {
  readonly id: string;
  readonly publishedAt: Date;
  /** When staff last published a change to it. Until they do, it is `publishedAt`. */
  readonly updatedAt: Date;
  /** The one that its texts are in, for `<article lang={entry.language}>`. */
  readonly language: Language;
  /** The languages in which it is published. */
  readonly languages: readonly Language[];
};
export type OnPage = {
  /** The full address of its page, from `path`. */
  readonly url: string;
  /** What search engines and social media show. The page of the entry has it by itself, and `seoHead` from `pakshi/react` puts it on another one. */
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
 * A page reads a single before staff have published it. Lists and blocks are empty until then.
 * Other fields have their default or `null`, even those that staff must fill in.
 */
type BeforeStaffWrite<F extends Fields, Values> = {
  readonly [K in keyof Values]: K extends keyof F
    ? F[K] extends { hasDefault: true } | { kind: "list" | "blocks" }
      ? Values[K]
      : Values[K] | null
    : Values[K];
};

type ModerationState = "approved" | "waiting" | "sent_back";
type Awaited = {
  readonly moderation: {
    /** Staff read what is `"waiting"`. What they sent back waits for its owner. */
    readonly state: ModerationState;
    /** Whether everybody reads a version of it, which can be an earlier one. */
    readonly isOnline: boolean;
    /** What staff wrote when they sent it back. */
    readonly note: string | null;
  };
};
/** The versions that `.latest` reads. */
export type Latest<C> =
  C extends Collection<
    infer M,
    infer F,
    infer U,
    infer O,
    infer Q,
    infer V,
    infer G,
    infer K,
    infer S
  >
    ? Collection<M, F, U, O, Q, V, G, K, S, "latest">
    : never;
/** What staff approved, as somebody finds it there. A visitor doesn't learn whose it is. */
export type Approved<C, A> = A extends "visitor"
  ? C extends Collection<
      infer M,
      infer F,
      infer U,
      infer O,
      infer Q,
      infer V,
      infer G,
      boolean,
      infer S,
      true
    >
    ? Collection<M, F, U, O, Q, V, G, true, S, true>
    : C
  : C;

/** One entry or record as your code reads it. */
export type ReadOne<C, P extends boolean, Language = string, Whole extends boolean = true> = Entry<
  C,
  P,
  Language,
  Whole,
  "saved"
>;

/** An event keeps the whole entry as it was when published or saved. */
export type EventEntry<C> = Entry<C, true, string, true, "snapshot">;

type Entry<
  C,
  P extends boolean,
  Language,
  Whole extends boolean,
  From extends "saved" | "snapshot",
> =
  C extends Collection<
    infer M,
    infer F,
    readonly Rule[],
    infer O,
    unknown,
    string,
    infer G,
    infer Kept,
    boolean,
    infer Version
  >
    ? Simplify<
        (M extends "content" | "single"
          ? Published<Language> & (true extends G ? OnPage : unknown)
          : Saved &
              OwnedBy<O, Kept> &
              (M extends "records" ? Paid : unknown) &
              ("latest" extends Version ? Awaited : unknown)) &
          (From extends "snapshot"
            ? Snapshot<F, P>
            : M extends "single"
              ? BeforeStaffWrite<F, Read<F, P, Whole>>
              : Read<F, P, Whole>)
      >
    : never;

type OneOf = string | { readonly in: readonly string[] } | { readonly not: string };
type SystemWhere<M, O> = M extends "content" | "single"
  ? { readonly id?: OneOf; readonly publishedAt?: Ordered<Date> }
  : {
      readonly id?: OneOf;
      readonly version?: string;
      readonly createdAt?: Ordered<Date>;
      readonly updatedAt?: Ordered<Date>;
    } & (M extends "records"
      ? { readonly paymentId?: OneOf | null | { readonly not: null } }
      : unknown) &
      (O extends true ? { readonly accountId?: OneOf | null | { readonly not: null } } : unknown);
/** What a filter of one collection can have, without what its references point at. */
type LineOf<C> =
  C extends Collection<infer M, infer F>
    ? Where<F, true> & SystemWhere<M, C["owned"]> & CantFilter<F>
    : never;
/** For whatever looks at one record alone, such as `if`. */
export type WhereOf<C> = C extends Collection<Made, infer F> ? LineOf<C> & FilterById<F> : never;
/** `courseId` is called `course` where its entry is meant, and `topicIds` are `topics`. */
type NameOfReference<K> = K extends `${infer Name}Ids`
  ? `${Name}s`
  : K extends `${infer Name}Id`
    ? Name
    : never;
/** The way back, for a sentence. */
type IdOf<K extends string, Names> = `${K}Id` extends Names
  ? `${K}Id`
  : K extends `${infer Name}s`
    ? `${Name}Ids`
    : `${K}Id`;
/** Who asks: the visitor with `site`, or the business with `site.system`. */
export type Actor = "visitor" | "business";
/** Content is for everybody, and of the rest a visitor reads their own. */
type MayRead<A, C> = A extends "business"
  ? true
  : C extends Collection<infer M, Fields, readonly Rule[], boolean, unknown>
    ? M extends "content" | "single"
      ? true
      : true extends C["owned" | "shared" | "moderated"]
        ? true
        : false
    : false;
/**
 * What a visitor doesn't filter by. Everybody whom they meet there is themselves, unless others share
 * records with them, and nobody learns whose the approved ones are.
 */
type NotTheirs<A, C> = A extends "visitor"
  ? C extends { readonly moderated: true }
    ? "accountId" | "paymentId"
    : C extends { readonly shared: true }
      ? never
      : "accountId"
  : never;
/** Where a reference to a product of the shop points. */
export type ShopProducts = "shop/products";
/** Follows a reference, as in `{ course: { level: "beginner" } }`. */
type Through<D extends Collections, F extends Fields, A> = {
  readonly [
    K in keyof F as F[K] extends ReferenceField ? NameOfReference<K> : never
  ]?: F[K] extends ReferenceField<infer To>
    ? To extends ShopProducts
      ? Problem<`Nothing filters by what is in a product. Filter by ${K & string}.`>
      : MayRead<A, D[To]> extends true
        ? WhereOf<D[To]>
        : Problem<`A visitor can't read ${To}, so nothing in a page filters by it. Use site.system.data.`>
    : never;
};
type Line<D extends Collections, C, A> =
  C extends Collection<Made, infer F>
    ? Omit<LineOf<C>, NotTheirs<A, C>> &
        (C extends { readonly moderated: "latest" }
          ? { readonly moderation?: ModerationState }
          : unknown) &
        Through<D, F, A> &
        FilterById<F, "account">
    : never;
/** What `where` takes in a read. */
export type Filters<D extends Collections, C, A> = Line<D, C, A> & {
  /** One of these must match too, as in `or: [{ status: "new" }, { status: "offered" }]`. */
  readonly or?: readonly Line<D, C, A>[];
};
/** Says what is wrong with a filter. A forgotten value would otherwise match every record. */
export type Checked<W, Allowed> = {
  readonly [K in keyof W]: K extends keyof Allowed
    ? {} extends Pick<W, K>
      ? W[K]
      : undefined extends W[K]
        ? Problem<`${K & string} may be undefined, and that would match everything. Check it first.`>
        : K extends "or"
          ? CheckedEach<W[K], Omit<Allowed, "or">>
          : K extends NameOfReference<keyof Allowed>
            ? W[K] extends object
              ? Checked<W[K], NonNullable<Allowed[K]>>
              : Problem<`${K} follows a reference. Write ${K}: { ... } with the fields of what it points at, or filter by ${IdOf<K, keyof Allowed>}.`>
            : [MayMiss<W[K]>] extends [never]
              ? W[K]
              : Problem<`${K & string}.${MayMiss<W[K]>} may be undefined, and that would match more than you asked for. Check it first.`>
    : Problem<UnknownName<K>>;
};
type Bound = "gt" | "gte" | "lt" | "lte" | "contains" | "startsWith";
/** The parts of a test that somebody wrote and that may be `undefined`. */
type MayMiss<Wanted> = {
  [B in keyof Wanted & Bound]: {} extends Pick<Wanted, B>
    ? never
    : undefined extends Wanted[B]
      ? B
      : never;
}[keyof Wanted & Bound];
/** On its own, because TypeScript only keeps a list a list if it is a parameter. */
type CheckedEach<Lines, Allowed> = { readonly [I in keyof Lines]: Checked<Lines[I], Allowed> };
type UnknownName<K> = K extends "OR" | "$or"
  ? "Write or: [{ ... }, { ... }]."
  : K extends "AND" | "and" | "$and"
    ? "Every line of where must match already. Put them side by side."
    : K extends "accountId"
      ? "In a page, nothing filters by accountId: the visitor's own records need no filter, and nobody learns whose the others are. Use site.system.data, in a collection with owned: true."
      : K extends "moderation"
        ? 'Only .latest has moderation, in a collection with moderated: true, as in site.data.reviews.latest.all({ where: { moderation: "waiting" } }).'
        : `There is no "${K & string}" to filter by.`;
/** A price sorts by its amount in the `currency` of the read. */
type Prices<F extends Fields> = {
  [K in keyof F]: F[K]["kind"] extends "price" ? K : never;
}[keyof F];
/**
 * What somebody may try to filter by and can't. Each has its sentence, because a name that a filter
 * doesn't know is otherwise answered with the whole type of the filter.
 */
type CantFilter<F extends Fields> = {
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
};
type FilterById<F extends Fields, Kind extends string = "reference" | "account"> = {
  readonly [
    K in keyof F & string as F[K] extends { kind: Kind } ? NameOfReference<K> : never
  ]?: Problem<`Filter by ${K}.`>;
};
export type OrderOf<C> =
  C extends Collection<infer M, infer F>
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
export type KeyOf<C, A> = A extends "visitor"
  ? C extends { readonly moderated: true }
    ? // Everybody's are there, so what each account has once finds none of them.
      Exclude<AnyKeyOf<C>, { readonly accountId: string }>
    : Without<AnyKeyOf<C>, "accountId">
  : AnyKeyOf<C>;
type AnyKeyOf<C> =
  C extends Collection<Made, infer F>
    ? | { readonly id: string }
      | {
          [K in keyof F]: F[K] extends Field<"slug" | "privateLink">
            ? { readonly [Q in K]: string }
            : never;
        }[keyof F]
      | RuleOf<C>
    : never;
/** The keys of the `unique` rules. A private link finds a record, and never makes one. */
type RuleOf<C, Saved extends boolean = true> =
  C extends Collection<Made, infer F, infer U, infer O>
    ? {
        [I in keyof U]: U[I] extends readonly string[]
          ? KeyFields<F, O, U[I][number], Saved>
          : KeyFields<F, O, U[I] & string, Saved>;
      }[number]
    : never;
export type UpsertKey<C, A> = A extends "visitor"
  ? Without<RuleOf<C, false>, "accountId">
  : RuleOf<C, false>;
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
export type KeyFields<
  F extends Fields,
  O,
  Names extends string,
  Saved extends boolean = true,
> = Simplify<
  {
    readonly [K in Names & keyof F]: F[K] extends Field<infer Kind, unknown, infer Input>
      ? Kind extends "select"
        ? Choice<Input, Saved>
        : Input
      : never;
  } & ("accountId" extends Names
    ? O extends true
      ? { readonly accountId: string }
      : unknown
    : unknown)
>;

/** What `include` brings that isn't in `data`: who somebody is, and a product as `site.shop` gives it. */
export interface Others {
  readonly account: unknown;
  readonly product: unknown;
}
/** What a reference points at, or `never` if whoever asks can't read it. */
type Pointed<
  D extends Collections,
  To extends string,
  O extends Others,
  Language,
  A,
> = To extends ShopProducts
  ? O["product"]
  : MayRead<A, D[To]> extends true
    ? ReadOne<Approved<D[To], A>, false, Language, false>
    : never;

/** `roomId` can bring `room`, and `authorIds` can bring `authors`. */
export type Included<D extends Collections, C, O extends Others, Language, A> =
  C extends Collection<Made, infer F, readonly Rule[], infer Owned>
    ? {
        readonly [
          K in keyof F as F[K] extends ReferenceField<infer To, infer Many>
            ? [Pointed<D, To, O, Language, A>] extends [never]
              ? never
              : K extends `${infer Name}Id`
                ? Many extends true
                  ? never
                  : Name
                : K extends `${infer Name}Ids`
                  ? `${Name}s`
                  : never
            : never
        ]: F[K] extends ReferenceField<infer To, infer Many>
          ? Many extends true
            ? readonly Pointed<D, To, O, Language, A>[]
            : Pointed<D, To, O, Language, A> | null
          : never;
      } & {
        readonly [
          K in keyof F as F[K] extends { kind: "account" }
            ? K extends `${infer Name}Id`
              ? Name
              : never
            : never
        ]: PersonTo<A, O["account"]> | null;
      } & (Owned extends true ? { readonly account: OwnerTo<A, C, O["account"]> | null } : unknown)
    : never;
type OwnerTo<A, C, Account> = A extends "visitor"
  ? C extends { readonly moderated: true }
    ? Pick<Person, "name">
    : Person
  : Account;
type PersonTo<A, Account> = A extends "business" ? Account : Person;
/** What a visitor learns about a person whom a record names, or who owns it. */
export interface Person {
  readonly id: string;
  readonly name: string | null;
}
