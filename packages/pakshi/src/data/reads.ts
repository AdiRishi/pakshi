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
  PrivateLink,
  Problem,
  Read,
  ReadOne,
  RejectOptions,
  Rule,
  Scalar,
  Say,
  Simplify,
} from "@repo/module/site";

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

export type FieldsOf<C> = C extends Collection ? C["fields"] : never;

/** The currencies that the prices of a site are in. A read in any other one would find no amount. */
export type PricedIn<D extends Collections> = {
  [N in keyof D]: D[N] extends Collection<Collection["made"], infer F>
    ? {
        [K in keyof F]: F[K] extends Field<"price", { readonly currency: infer Cur }, unknown>
          ? Cur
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

export type One<C, All, P, Cur, L, Options, Whole extends boolean> = ReadIn<L> &
  InCurrency<Cur> & {
    /** Brings what a reference points at. It is `null` if that isn't published. */
    include?: { readonly [K in keyof All]?: true | undefined } | undefined;
    /**
     * Adds the fields marked `private`, and `opened`. In a page they come only for what the visitor may
     * open: their own records, and content that they have access to. So look at `opened` first.
     */
    withPrivate?: P | undefined;
    /**
     * Only these fields and `id`, as in `select: { title: true, day: true }`. The rest isn't read, and
     * doesn't go to the browser. An empty selection brings the whole entry.
     */
    select?:
      | {
          readonly [K in keyof ReadOne<C, true, L, Whole>]?: K extends HiddenIn<C, P>
            ? Problem<`${K & string} is private. Add withPrivate: true, and check first that this visitor may see it.`>
            : true | undefined;
        }
      | undefined;
  } & RejectOptions<
    KeysOf<Options>,
    "populate" | "with" | "depth",
    "Use include, as in include: { course: true }."
  > &
  RejectOptions<
    KeysOf<Options>,
    "fields" | "columns",
    "Use select, as in select: { title: true }."
  > &
  RejectOptions<KeysOf<Options>, "locale", "Use language.">;
/** The private fields, unless the read asks for them. */
type HiddenIn<C, P> = [P] extends [true]
  ? never
  : Exclude<keyof ReadOne<C, true>, keyof ReadOne<C, false>>;
/** Nobody learns in a page whose the approved records are. */
type HiddenOwner<A, C> = A extends "visitor"
  ? C extends { readonly moderated: true }
    ? "accountId"
    : never
  : never;
type Filtered<Allowed, W, Options> = {
  /** As in `{ status: "open", seats: { gte: 2 }, repliedAt: null }`. Every line must match. */
  where?: W & Checked<W, Allowed>;
} & RejectOptions<KeysOf<Options>, "filter", "Use where.">;
export type Find<C, Allowed, W, Options> = Filtered<Allowed, W, Options> & {
  orderBy?: OrderOf<C>;
} & RejectOptions<
    KeysOf<Options>,
    "sort" | "order" | "sortBy",
    'Use orderBy, as in orderBy: { day: "asc" }.'
  >;
/** How much of a list. Every list in Pakshi takes these. */
export type Paged<Options> = {
  /** How many at most, up to 100. For all of them use `all()`. */
  limit: number;
  /** For "Show more": the `nextCursor` of the page before. An unknown one starts from the top. */
  cursor?: string | null;
  /** For page numbers, from 1. Use it with `total: true`. */
  page?: number;
  /** Adds `total`, the number of all matches. */
  total?: boolean | undefined;
} & RejectOptions<KeysOf<Options>, "take" | "first" | "pageSize" | "perPage", "Use limit."> &
  RejectOptions<
    KeysOf<Options>,
    "skip" | "offset",
    "Use page: 2 for page numbers, or cursor for Show more."
  >;

type Option<O, K extends PropertyKey> = O extends unknown
  ? K extends keyof O
    ? O[K]
    : undefined
  : never;
export type Flag<O, K extends PropertyKey> = [O] extends [Record<K, true>] ? true : false;

type Definite<T> = { [K in keyof T]-?: undefined extends T[K] ? never : K }[keyof T];
type Requested<Entry, Keys> = Keys extends object
  ? Pick<Entry, keyof Entry & Definite<Keys>> &
      Partial<Pick<Entry, Exclude<keyof Entry & keyof Keys, Definite<Keys>>>>
  : {};
type Selected<Entry, S> = S extends object
  ? keyof S extends never
    ? Entry
    : Pick<Entry, keyof Entry & "id"> & Requested<Entry, S>
  : Entry;
type Project<Entry, All, O> =
  Extract<keyof O, "select" | "include"> extends never
    ? Entry
    : Simplify<Selected<Entry, Option<O, "select">> & Requested<All, Option<O, "include">>>;

export type With<C, A, All, O, L, Whole extends boolean> = unknown extends O
  ? ReadOne<C, false, L, Whole>
  : O extends { withPrivate: true }
    ? | Simplify<
          { readonly opened: true } & Project<OwnersLink<ReadOne<C, true, L, Whole>, A, C>, All, O>
        >
      | (A extends "visitor"
          ? Simplify<{ readonly opened: false } & Project<ReadOne<C, false, L, Whole>, All, O>>
          : never)
    : Project<ReadOne<C, false, L, Whole>, All, O>;

type TimePart = "day" | "week" | "month" | "year";
type Moment<M, F extends Fields> =
  | { [K in keyof F]: F[K] extends { kind: "date" | "datetime" } ? K : never }[keyof F]
  | (M extends "content" ? "publishedAt" : "createdAt" | "updatedAt");
/** One value that tells groups apart. An amount or a list doesn't. */
type Grouping<F extends Fields> = {
  [K in Scalar<F>]: F[K]["kind"] extends "money" | "datetime"
    ? never
    : F[K] extends Field<string, infer V, unknown>
      ? V extends readonly unknown[]
        ? never
        : K
      : never;
}[Scalar<F>];
/** What `by` takes: a field, or a part of a day or a moment. */
type By<C, Hidden> =
  C extends Collection<infer M, infer F, readonly Rule[], infer O>
    ? | Exclude<Grouping<F> | (O extends true ? "accountId" : never), Hidden>
      | { readonly [K in TimePart]?: Exclude<Moment<M, F>, Hidden> | undefined }
    : never;
type Joined<U> = (U extends unknown ? (one: U) => void : never) extends (one: infer All) => void
  ? All
  : never;
type NamedBy<C, Group> = Group extends keyof FieldsOf<C>
  ? Read<Pick<FieldsOf<C>, Group>, true>
  : Group extends "accountId"
    ? { readonly accountId: string | null }
    : Requested<{ readonly [K in TimePart]: string | null }, Group>;
type GroupOf<C, B extends readonly unknown[]> = B extends readonly [infer First, ...infer Rest]
  ? NamedBy<C, First> & GroupOf<C, Rest>
  : B extends readonly [...infer Rest, infer Last]
    ? GroupOf<C, Rest> & NamedBy<C, Last>
    : Partial<Joined<NamedBy<C, B[number]>>>;
type Tally<C, B, Single, Row> = B extends readonly unknown[]
  ? readonly Simplify<GroupOf<C, B> & Row>[]
  : Single;
type Summed<X> =
  X extends Field<"money", infer V, unknown>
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
// The empty tuple makes TypeScript infer tuple literals even in conditional expressions.
type Groupings<B> = readonly [] | readonly B[];
type Tallied<Allowed, W, B, P, Options> = Filtered<Allowed, W, Options> & {
  /**
   * One row for each value, as in `by: ["status"]`, or for each month, as in
   * `by: [{ month: "createdAt" }]`. There is also `day`, `week` and `year`, in the time zone of the
   * site. What has no entry has no row.
   */
  by?: Groupings<B> | undefined;
  /** Lets `by` and `sum` use the private fields. Whoever gets the answer learns something of them. */
  withPrivate?: P | undefined;
};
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

/** For whatever is different in each language. */
export interface InLanguage<L> {
  /** Another language than the one of the page. In a handler, the default is the site's first. */
  language?: L;
}
/** For what staff publish in some languages and not in others. */
interface ReadIn<L> extends InLanguage<L> {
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

type KeysOf<T> = T extends unknown ? keyof T & string : never;
type Extra<Given, Allowed> = {
  [K in Exclude<KeysOf<Given>, keyof Allowed>]: Problem<`There is no "${K}" here.`>;
};
// TypeScript widens a computed sort column to a string index when the column is a union.
type CheckedKeys<O> =
  | "select"
  | "include"
  | (string extends KeysOf<Option<O, "orderBy">> ? never : "orderBy");
type OptionsOf<O, Allowed> = Allowed &
  (unknown extends O
    ? unknown
    : Extra<O, Allowed> & {
        [K in CheckedKeys<O> & keyof Allowed]?:
          | Extra<Option<O, K>, NonNullable<Option<Allowed, K>>>
          | undefined;
      });

// An optional parameter would strip undefined from a forwarded argument during inference.
export type ReadArgs<O, Allowed> = [] | [options: O & (OptionsOf<O, Allowed> | undefined)];
export type ListOptions<O, Allowed> = O & OptionsOf<O, Allowed>;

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
> {
  /** For the types only. */
  readonly [reads]?: { readonly of: C; readonly language: L };
  /** One, by its ID or by something unique, as in `get({ slug })`. `null` if there is none. */
  get<
    const K extends string | Key,
    P extends boolean = false,
    const O extends object | undefined = object,
  >(
    key: K & KeyProblem<K, Key>,
    ...args: ReadArgs<O, One<C, All, P, Cur, L, O, true>>
  ): Promise<With<C, A, All, O, L, true> | null>;
  /** One page of them, at most `limit`. */
  list<const W extends Allowed, P extends boolean = false, const O = unknown>(
    options: O & OptionsOf<O, Find<C, Allowed, W, O> & Paged<O> & One<C, All, P, Cur, L, O, false>>,
  ): Promise<Page<With<C, A, All, O, L, false>, Flag<O, "total">>>;
  /** All of them: `await` it for a list of up to 1,000, or loop with `for await`. */
  all<
    const W extends Allowed,
    P extends boolean = false,
    const O extends object | undefined = object,
  >(
    ...args: ReadArgs<O, Find<C, Allowed, W, O> & One<C, All, P, Cur, L, O, false>>
  ): Everything<With<C, A, All, O, L, false>>;
  /**
   * How many match. With `by` it is a row for each group, as in `count({ by: ["status"] })`, which gives
   * `[{ status: "new", count: 4 }]`.
   */
  count<
    const W extends Allowed,
    P extends boolean = false,
    const O extends object | undefined = object,
  >(
    ...args: ReadArgs<
      O,
      ReadIn<L> & Tallied<Allowed, W, By<C, HiddenIn<C, P> | HiddenOwner<A, C>>, P, O>
    >
  ): Promise<Tally<C, Option<O, "by">, number, { readonly count: number }>>;
  /**
   * Adds up a number or an amount, as in `sum("total")`, or for each group, as in
   * `sum("total", { by: [{ month: "createdAt" }] })`. A field in several currencies has one sum for
   * each of them.
   */
  sum<
    const X extends keyof FieldsOf<C>,
    const W extends Allowed,
    P extends boolean = false,
    const O extends object | undefined = object,
  >(
    field: X & SumProblem<C, X, HiddenIn<C, P>>,
    ...args: ReadArgs<
      O,
      ReadIn<L> & Tallied<Allowed, W, By<C, HiddenIn<C, P> | HiddenOwner<A, C>>, P, O>
    >
  ): Promise<
    Tally<
      C,
      Option<O, "by">,
      Summed<FieldsOf<C>[X]>,
      {
        readonly sum: Summed<FieldsOf<C>[X]>;
        /** How many match, including entries without this amount. */
        readonly count: number;
      }
    >
  >;
}
