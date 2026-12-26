import type {
  Checked,
  Collection,
  Collections,
  ExactKey,
  Field,
  Fields,
  Filters,
  KeyOf,
  Money,
  OrderOf,
  OtherNames,
  PrivateLink,
  Problem,
  Read,
  ReadOne,
  Scalar,
  Say,
  Simplify,
  Unavailable,
} from "@repo/module/site";

import type { otherReads } from "./client.ts";

export type Page<T, Total extends boolean = false> = {
  readonly items: readonly T[];
  /** Pass it back as `cursor` for the next page. `null` on the last one. */
  readonly nextCursor: string | null;
} & (Total extends true ? { /** All matches, on every page. */ readonly total: number } : unknown);

/**
 * All of them. `await` it for a list, which is refused above 1,000. Or loop over it with `for await`,
 * however many there are.
 */
export interface Everything<T> extends AsyncIterable<T>, PromiseLike<readonly T[]> {}

/** The currencies that the prices of a site are in. A read in any other one would find no amount. */
export type PricedIn<D extends Collections> = {
  [N in keyof D]: D[N] extends Collection<any, infer F, any, any>
    ? {
        [K in keyof F]: F[K] extends Field<"price", infer Value, any, any, any, any, any, any>
          ? Value extends { readonly currency: infer Cur }
            ? Cur
            : never
          : never;
      }[keyof F]
    : never;
}[keyof D];

/** For whatever reads entries. */
export interface InCurrency<Cur> {
  /**
   * The currency of a `field.price`. The default is the first one that the site collects. A visitor who
   * has a currency in the field of `payments.currencyFrom` gets that one. A price
   * without an amount in it comes in the first currency of its field that it has one in.
   */
  currency?: [Cur] extends [never]
    ? Problem<"No collection of this site has a field.price, so a read has no currency to choose.">
    : Cur;
}

export type One<
  I extends PropertyKey,
  P,
  Cur,
  S extends PropertyKey = never,
  Hidden = never,
> = InCurrency<Cur> & {
  /** Brings what a reference points at. It is `null` if that isn't published. */
  include?: { readonly [K in I]?: true };
  /**
   * Adds the fields marked `private`, and `opened`. In a page they come only for what the visitor may
   * open: their own records, and content that they have access to. So look at `opened` first.
   */
  withPrivate?: P;
  /**
   * Only these fields and `id`, as in `select: { title: true, day: true }`. The rest isn't read, and
   * doesn't go to the browser.
   */
  select?: {
    readonly [K in S]?: K extends Hidden
      ? Problem<`${K & string} is private. Add withPrivate: true, and check first that this visitor may see it.`>
      : true;
  };
  /** @deprecated */ populate?: Problem<"Use include, as in include: { course: true }.">;
  /** @deprecated */ with?: Problem<"Use include, as in include: { course: true }.">;
  /** @deprecated */ depth?: Problem<"Use include, as in include: { course: true }.">;
  /** @deprecated */ fields?: Problem<"Use select, as in select: { title: true }.">;
  /** @deprecated */ columns?: Problem<"Use select, as in select: { title: true }.">;
  /** @deprecated */ locale?: Problem<"Use language.">;
};
/** The private fields, unless the read asks for them. */
export type HiddenIn<C, P> = [P] extends [true]
  ? never
  : Exclude<keyof ReadOne<C, true>, keyof ReadOne<C, false>>;
/** Nobody learns in a page whose the approved records are. */
type HiddenOwner<A, C> = A extends "visitor"
  ? C extends { readonly moderated: true }
    ? "accountId"
    : never
  : never;
type Filtered<Allowed, W> = {
  /** As in `{ status: "open", seats: { gte: 2 }, repliedAt: null }`. Every line must match. */
  where?: W & Checked<W, Allowed>;
  /** @deprecated */ filter?: Problem<"Use where.">;
};
type Sorted<C> = {
  orderBy?: OrderOf<C>;
  /** @deprecated */ sort?: Problem<'Use orderBy, as in orderBy: { day: "asc" }.'>;
  /** @deprecated */ order?: Problem<'Use orderBy, as in orderBy: { day: "asc" }.'>;
  /** @deprecated */ sortBy?: Problem<'Use orderBy, as in orderBy: { day: "asc" }.'>;
};
/** `Many` is inferred, and is `never` if somebody forgot it. So the compiler can say what else there is. */
type HowMany<Many> = {
  /** How many at most, up to 100. For all of them use `all()`. */
  limit?: Many;
} & ([Many] extends [never] ? Problem<Say<"noLimit">> : unknown);
/** What to find, and in which order. */
export type Find<C, Allowed, W> = Filtered<Allowed, W> & Sorted<C>;
/** How much of a list. Every list in Pakshi takes these. */
export type Paged<T extends boolean = boolean, Many extends number = number> = HowMany<Many> & {
  /** For "Show more": the `nextCursor` of the page before. An unknown one starts from the top. */
  cursor?: string | null;
  /** For page numbers, from 1. Use it with `total: true`. */
  page?: number;
  /** Adds `total`, the number of all matches. */
  total?: T;
  /** @deprecated */ take?: Problem<"Use limit.">;
  /** @deprecated */ first?: Problem<"Use limit.">;
  /** @deprecated */ pageSize?: Problem<"Use limit.">;
  /** @deprecated */ perPage?: Problem<"Use limit.">;
  /** @deprecated */ skip?: Problem<"Use page: 2 for page numbers, or cursor for Show more.">;
  /** @deprecated */ offset?: Problem<"Use page: 2 for page numbers, or cursor for Show more.">;
};

export type With<
  C,
  A,
  All,
  I extends keyof All,
  P extends boolean,
  L,
  Whole extends boolean = true,
  S extends PropertyKey = never,
> = P extends true
  ? | Added<
        { readonly opened: true } & Selected<OwnersLink<ReadOne<C, true, L, Whole>, A, C>, S>,
        All,
        I
      >
    | (A extends "visitor"
        ? Added<{ readonly opened: false } & Selected<ReadOne<C, false, L, Whole>, S>, All, I>
        : never)
  : [I, S] extends [never, never]
    ? ReadOne<C, false, L, Whole>
    : Added<Selected<ReadOne<C, false, L, Whole>, S>, All, I>;
type FieldsOf<C> = C extends Collection<any, infer F, any, any> ? F : never;
type TimePart = "day" | "week" | "month" | "year";
type Moment<M, F extends Fields> =
  | { [K in keyof F]: F[K] extends { kind: "date" | "datetime" } ? K : never }[keyof F]
  | (M extends "content" ? "publishedAt" : "createdAt" | "updatedAt");
/** One value that tells groups apart. An amount or a list doesn't. */
type Grouping<F extends Fields> = {
  [K in Scalar<F>]: F[K]["kind"] extends "money" | "datetime"
    ? never
    : F[K] extends Field<any, infer V, any, any, any, any>
      ? V extends readonly unknown[]
        ? never
        : K
      : never;
}[Scalar<F>];
/** What `by` takes: a field, or a part of a day or a moment. */
type By<C, Hidden> =
  C extends Collection<infer M, infer F, any, infer O>
    ? | Exclude<Grouping<F> | (O extends true ? "accountId" : never), Hidden>
      | { readonly [K in TimePart]?: Exclude<Moment<M, F>, Hidden> }
    : never;
type Joined<U> = (U extends unknown ? (one: U) => void : never) extends (one: infer All) => void
  ? All
  : never;
type NamedBy<C, Group> = Group extends keyof FieldsOf<C>
  ? Read<Pick<FieldsOf<C>, Group>, true>
  : Group extends "accountId"
    ? { readonly accountId: string | null }
    : { readonly [K in keyof Group]-?: string | null };
type GroupOf<C, B> = B extends readonly (infer Group)[] ? Joined<NamedBy<C, Group>> : unknown;
type Summed<X> =
  X extends Field<"money", infer V, any, any, any, any>
    ? V
    : X extends { kind: "amount" }
      ? readonly Money[]
      : number;
type Summable<F extends Fields> = {
  [K in keyof F]: F[K] extends { kind: "number" | "money" | "amount" } ? K : never;
}[keyof F];
type SumProblem<C, X, Hidden> = X extends Hidden
  ? Problem<`${X & string} is private. Add withPrivate: true, and check first that this visitor may see it.`>
  : X extends Summable<FieldsOf<C>>
    ? unknown
    : Problem<"sum adds up a number or an amount. To count entries by something, use count({ by: [...] }).">;
type Tallied<Allowed, W, B, P> = Filtered<Allowed, W> & {
  /**
   * One row for each value, as in `by: ["status"]`, or for each month, as in
   * `by: [{ month: "createdAt" }]`. There is also `day`, `week` and `year`, in the time zone of the
   * site. What has no entry has no row.
   */
  by?: B;
  /** Lets `by` and `sum` use the private fields. Whoever gets the answer learns something of them. */
  withPrivate?: P;
};
type Selected<Entry, S extends PropertyKey> = [S] extends [never]
  ? Entry
  : Pick<Entry, Extract<keyof Entry, S | "id">>;
/**
 * Somebody whom `readers` names gets `null` for a private link, which is only for the owner. What staff
 * have approved has none for anybody, because the link opens the latest version.
 */
type OwnersLink<One, A, C> = C extends { readonly moderated: true }
  ? MaybeLink<One>
  : A extends "visitor"
    ? C extends { readonly shared: true }
      ? MaybeLink<One>
      : One
    : One;
type MaybeLink<One> = {
  [K in keyof One]: [One[K]] extends [PrivateLink] ? One[K] | null : One[K];
};
type Added<One, All, I extends keyof All> = Simplify<One & Pick<All, I>>;

/** For whatever is different in each language. */
export interface InLanguage<L> {
  /** Another language than the one of the page. In a handler, the default is the site's first. */
  language?: L;
}
/** For what staff publish in some languages and not in others. */
export interface ReadIn<L> extends InLanguage<L> {
  /**
   * Also brings what isn't published in this language, in the first language of the site that it has,
   * with what `include` adds. `language` of each entry says which one that is.
   */
  fallback?: boolean;
}

/** Also for something that is a text or a key, whichever a function got. */
type KeyProblem<K, Key> = [Extract<K, string>] extends [never]
  ? ExactKey<K, Key>
  : // Without a key that fits, TypeScript falls back to all of them, and then their list helps more.
    [string | Key] extends [K]
    ? unknown
    : Problem<Say<"plainKey">>;

/** Reads are the same for every collection. */
export declare const reads: unique symbol;
export interface Reads<
  D extends Collections,
  C,
  A,
  All,
  L,
  Cur,
  Key = KeyOf<C, A>,
  Allowed = Filters<D, C, A>,
> extends OtherNames<typeof otherReads> {
  /** For the types only. */
  readonly [reads]?: { readonly of: C; readonly language: L };
  /** One, by its ID or by something unique, as in `get({ slug })`. `null` if there is none. */
  get<
    const K extends string | Key,
    I extends keyof All = never,
    P extends boolean = false,
    S extends keyof ReadOne<C, true, L> = never,
  >(
    key: K & KeyProblem<K, Key>,
    options?: ReadIn<L> & One<I, P, Cur, S, HiddenIn<C, P>>,
  ): Promise<With<C, A, All, I, P, L, true, S> | null>;
  /** One page of them, at most `limit`. */
  list<
    const W extends Allowed,
    I extends keyof All = never,
    P extends boolean = false,
    T extends boolean = false,
    Many extends number = never,
    S extends keyof ReadOne<C, true, L, false> = never,
  >(
    options: ReadIn<L> &
      Filtered<Allowed, W> &
      Sorted<C> &
      Paged<T, Many> &
      One<I, P, Cur, S, HiddenIn<C, P>>,
  ): Promise<Page<With<C, A, All, I, P, L, false, S>, T>>;
  /** @deprecated */
  list(): Unavailable<Say<"noLimit">>;
  /** All of them: `await` it for a list of up to 1,000, or loop with `for await`. */
  all<
    const W extends Allowed,
    I extends keyof All = never,
    P extends boolean = false,
    S extends keyof ReadOne<C, true, L, false> = never,
  >(
    options?: ReadIn<L> & Filtered<Allowed, W> & Sorted<C> & One<I, P, Cur, S, HiddenIn<C, P>>,
  ): Everything<With<C, A, All, I, P, L, false, S>>;
  /**
   * How many match. With `by` it is a row for each group, as in `count({ by: ["status"] })`, which gives
   * `[{ status: "new", count: 4 }]`.
   */
  count<
    const W extends Allowed,
    P extends boolean = false,
    const B extends readonly By<C, HiddenIn<C, P> | HiddenOwner<A, C>>[] = never,
  >(
    options?: ReadIn<L> & Tallied<Allowed, W, B, P>,
  ): Promise<
    [B] extends [never] ? number : readonly Simplify<GroupOf<C, B> & { readonly count: number }>[]
  >;
  /**
   * Adds up a number or an amount, as in `sum("total")`, or for each group, as in
   * `sum("total", { by: [{ month: "createdAt" }] })`. A field in several currencies has one sum for
   * each of them.
   */
  sum<
    const X extends keyof FieldsOf<C>,
    const W extends Allowed,
    P extends boolean = false,
    const B extends readonly By<C, HiddenIn<C, P> | HiddenOwner<A, C>>[] = never,
  >(
    field: X & SumProblem<C, X, HiddenIn<C, P>>,
    options?: ReadIn<L> & Tallied<Allowed, W, B, P>,
  ): Promise<
    [B] extends [never]
      ? Summed<FieldsOf<C>[X]>
      : readonly Simplify<
          GroupOf<C, B> & {
            readonly sum: Summed<FieldsOf<C>[X]>;
            /** How many match, also those without this amount. */
            readonly count: number;
          }
        >[]
  >;
}
