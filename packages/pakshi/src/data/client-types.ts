import type {
  Unavailable,
  Wrong,
  Say,
  Left,
  Collection,
  Collections,
  Checked,
  ExactKey,
  Included,
  KeyOf,
  OrderOf,
  ReadOne,
  UpsertKey,
  WhereOf,
  Without,
  Changes,
  New,
  Simplify,
  Field,
  Fields,
  OtherNames,
  Problem,
} from "@repo/module/site";

import type { otherReads, otherWrites } from "./client.ts";

export type Page<T> = {
  readonly items: readonly T[];
  /** Pass it back as `cursor` for the next page. `null` on the last one. */
  readonly nextCursor: string | null;
};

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
   * The currency of a `field.price`. The default is the first one that the site collects. A price
   * without an amount in it comes in the first currency of its field that it has one in.
   */
  currency?: [Cur] extends [never]
    ? Problem<"No collection of this site has a field.price, so a read has no currency to choose.">
    : Cur;
}

export type One<I extends PropertyKey, P, Cur> = InCurrency<Cur> & {
  /** Brings what a reference points at. It is `null` if that isn't published. */
  include?: { readonly [K in I]?: true };
  /** Adds the fields marked `private`. Check that this visitor may see them first. */
  withPrivate?: P;
  /** @deprecated */ populate?: Problem<"Use include, as in include: { course: true }.">;
  /** @deprecated */ with?: Problem<"Use include, as in include: { course: true }.">;
  /** @deprecated */ depth?: Problem<"Use include, as in include: { course: true }.">;
  /** @deprecated */ locale?: Problem<"Use language.">;
};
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
type Paged = {
  /** Up to 100. The default is 25. */
  limit?: number;
  cursor?: string | null;
  /** @deprecated */ take?: Problem<"Use limit.">;
  /** @deprecated */ first?: Problem<"Use limit.">;
  /** @deprecated */ pageSize?: Problem<"Use limit.">;
  /** @deprecated */ perPage?: Problem<"Use limit.">;
  /** @deprecated */ skip?: Problem<"Use cursor, with the nextCursor of the page before.">;
  /** @deprecated */ offset?: Problem<"Use cursor, with the nextCursor of the page before.">;
};

type With<C, All, I extends keyof All, P extends boolean, L, Whole extends boolean = true> = [
  I,
] extends [never]
  ? ReadOne<C, P, L, Whole>
  : Simplify<ReadOne<C, P, L, Whole> & Pick<All, I>>;

/** A site with several languages must say which one. */
type InLanguage<L> = { language: L };
/** Whether something in these fields is another in each language, also inside a list or a group. */
type InEach<F> = {
  [K in keyof F]: F[K] extends { translated: true }
    ? true
    : F[K] extends { readonly fields: infer Inside }
      ? InEach<Inside>
      : F[K] extends { readonly types: infer Types }
        ? { [T in keyof Types]: InEach<Types[T]> }[keyof Types]
        : false;
}[keyof F];
/** Whether the languages of a collection differ. A single in which nothing is translated is the same in all of them. */
export type Differs<C> = C extends { readonly made: "single"; readonly fields: infer F }
  ? true extends InEach<F>
    ? true
    : false
  : true;
type Args<Needs, L, O> = Needs extends true
  ? [options: O & InLanguage<L>]
  : [
      options?: O & {
        /** For the content that `include` brings, and for `url`. The default is the site's first language. */ language?: L;
      },
    ];

/** Reads are the same for every collection. */
declare const reads: unique symbol;
interface Reads<C, All, L, Needs, Cur, Key = KeyOf<C>, Allowed = WhereOf<C>> extends OtherNames<
  typeof otherReads
> {
  /** For the types only. */
  readonly [reads]?: { readonly of: C; readonly language: L };
  /** One, by its ID or by something unique, as in `get({ slug })`. `null` if there is none. */
  get<const K extends string | Key, I extends keyof All = never, P extends boolean = false>(
    idOrKey: K & (K extends string ? unknown : ExactKey<K, Key>),
    ...options: Args<Needs, L, One<I, P, Cur>>
  ): Promise<With<C, All, I, P, L> | null>;
  /** One page of them. */
  list<const W extends Allowed, I extends keyof All = never, P extends boolean = false>(
    ...options: Args<Needs, L, Filtered<Allowed, W> & Sorted<C> & Paged & One<I, P, Cur>>
  ): Promise<Page<With<C, All, I, P, L, false>>>;
  /** Every match, for a `for await` loop in a job. */
  all<const W extends Allowed, I extends keyof All = never, P extends boolean = false>(
    ...options: Args<Needs, L, Filtered<Allowed, W> & Sorted<C> & One<I, P, Cur>>
  ): AsyncIterable<With<C, All, I, P, L, false>>;
  count<const W extends Allowed>(...options: Args<Needs, L, Filtered<Allowed, W>>): Promise<number>;
}

type LeftOf<C> = C extends Collection<any, infer F, any, infer O, infer Q> ? Left<F, Q, O> : never;

interface ContentClient<C, All, L, Needs, Cur> extends Reads<C, All, L, Needs, Cur> {
  /** How much more staff can plan, by the collection's `capacity`. */
  readonly left: LeftOf<C>;
  readonly create: Wrong<Say<"createContent">>;
  readonly update: Wrong<Say<"changeContent">>;
  readonly upsert: Wrong<Say<"changeContent">>;
  readonly delete: Wrong<Say<"deleteContent">>;
}

interface SingleClient<C, All, L, Needs, Cur> {
  readonly [reads]?: { readonly of: C; readonly language: L };
  /**
   * Before staff first publish it, a field has its default, and `null` if it has none. So a page
   * shows nothing for what is `null`, or says that it comes soon. Published in one language, it has
   * the fields that aren't translated in every language.
   */
  get<I extends keyof All = never, P extends boolean = false>(
    ...options: Args<Needs, L, One<I, P, Cur>>
  ): Promise<With<C, All, I, P, L>>;
}

export type Condition<C, W> = {
  /** Changes nothing unless the stored record matches, as in `{ if: { status: "open" } }`. */
  if?: W & Checked<W, WhereOf<C>>;
};
type Forever = {
  /**
   * Keeps nothing of the record: not in Studio, and none of its files. It also takes what
   * `whenDeleted: "delete"` deletes with it, and a record that was deleted before. For what you
   * promised to forget, such as personal details after a year.
   */
  forever?: boolean;
};
type GivenId = {
  /**
   * Only for a record that something else knows by an ID already: one that you move here, or one that
   * a caller may send twice. The second time is refused as "duplicate". Leave it out otherwise.
   */
  id?: string;
};
type NewOf<F extends Fields, O, Mine> = Simplify<
  New<F> &
    (O extends true ? (Mine extends true ? unknown : { readonly accountId: string }) : unknown)
>;

/** Each of these returns the saved record. If nothing was saved, it throws a `Refusal`, so you can't miss it. */
interface Writes<C, F extends Fields, O, Mine, L> extends OtherNames<typeof otherWrites> {
  /** Refusals: "invalid", "out_of_range", "duplicate", "full". */
  create(values: NewOf<F, O, Mine>, options?: GivenId): Promise<ReadOne<C, false, L>>;
  /** Fields that you leave out stay as they are. Refusals: those of `create`, "not_found" and "condition". */
  update<const W extends WhereOf<C>>(
    id: string,
    changes: Changes<F>,
    options?: Condition<C, W>,
  ): Promise<ReadOne<C, false, L>>;
  /**
   * Changes the record that has this key, or creates it. `mine.upsert` never touches anyone else's:
   * that is "duplicate". Safe to repeat. Refusals: "invalid", "out_of_range", "duplicate" on
   * another rule or if someone is paying for this one, "full".
   */
  upsert<const K extends UpsertKey<C, Mine>>(
    key: K & ExactKey<K, UpsertKey<C, Mine>>,
    values: Omit<NewOf<F, O, Mine>, keyof K>,
  ): Promise<ReadOne<C, false, L>>;
  /**
   * Frees its place. Staff still find it in Studio for 30 days, unless you say `forever: true`. It
   * gives no money back: `site.payments.refund({ bookings: id })` does both. Open bills for it
   * close, and a subscription that pays for it stops. Money that was already on its way goes back.
   * Refusals: "not_found", "condition", "in_use".
   */
  delete<const W extends WhereOf<C>>(
    id: string,
    options?: Condition<C, W> & Forever,
  ): Promise<void>;
}

interface RecordsClient<C, F extends Fields, O, All, L, Cur>
  extends Reads<C, All, L, false, Cur>, Writes<C, F, O, false, L> {
  /**
   * How many places are left, by the collection's `capacity`. With several rules it is what one
   * more record may take: 0 if any of them is full, and otherwise the fewest that `counts` leaves,
   * or the smallest number if none has `counts`. For a period it is the fewest at any moment in it.
   * Places that are held while someone pays are taken, except the visitor's own. Many calls at once
   * are one query. If a rule has a `name`, `left("bus")` and `left("tables", { tableId })` ask
   * about that one alone.
   */
  readonly left: LeftOf<C>;
  /** The same methods, for the visitor's own records only. Someone else's is `null`. */
  readonly mine: O extends true ? Mine<C, F, O, All, L, Cur> : Unavailable<Say<"notOwned">>;
}
/** Only the records of the visitor. Anyone who isn't signed in goes to the sign-in page. */
export interface Mine<C, F extends Fields, O, All, L, Cur>
  extends
    Reads<C, All, L, false, Cur, Without<KeyOf<C>, "accountId">, Omit<WhereOf<C>, "accountId">>,
    Writes<C, F, O, true, L> {}

export type DataClient<D extends Collections, Account, L, Needs> = {
  readonly [N in keyof D]: D[N] extends Collection<infer M, infer F, any, infer O>
    ? M extends "content"
      ? ContentClient<D[N], Included<D, D[N], Account, L>, L, Needs, PricedIn<D>>
      : M extends "single"
        ? SingleClient<
            D[N],
            Included<D, D[N], Account, L>,
            L,
            Needs extends true ? Differs<D[N]> : false,
            PricedIn<D>
          >
        : RecordsClient<D[N], F, O, Included<D, D[N], Account, L>, L, PricedIn<D>>
    : never;
};

/** Writes inside `site.batch`. Nothing is saved until the end, and there are no reads. */
interface BatchWrites<C, F extends Fields, O, Mine = false> {
  /** Returns the ID it will have, so that later writes can point at it. */
  create(values: NewOf<F, O, Mine>, options?: GivenId): string;
  update<const W extends WhereOf<C>>(
    id: string,
    changes: Changes<F>,
    options?: Condition<C, W>,
  ): void;
  upsert<const K extends UpsertKey<C, Mine>>(
    key: K & ExactKey<K, UpsertKey<C, Mine>>,
    values: Omit<NewOf<F, O, Mine>, keyof K>,
  ): void;
  delete<const W extends WhereOf<C>>(id: string, options?: Condition<C, W> & Forever): void;
}
interface ContentInBatch {
  readonly create: Wrong<Say<"changeContent">>;
  readonly update: Wrong<Say<"changeContent">>;
  readonly upsert: Wrong<Say<"changeContent">>;
  readonly delete: Wrong<Say<"changeContent">>;
}
export type BatchClient<D extends Collections> = {
  readonly [N in keyof D]: D[N] extends Collection<infer M, infer F, any, infer O>
    ? M extends "records" | "form"
      ? BatchWrites<D[N], F, O> &
          (O extends true
            ? {
                /** The visitor's own records only. */ readonly mine: BatchWrites<D[N], F, O, true>;
              }
            : unknown)
      : ContentInBatch
    : never;
};

/** One collection, with one record. */
export type OneNewRecord<D extends Collections> = {
  [N in RecordNames<D>]: {
    readonly [K in N]: D[N] extends Collection<any, infer F, any, infer O>
      ? NewForBuyer<F, O> & { readonly [Symbol.iterator]?: never }
      : never;
  } & { readonly [K in Exclude<RecordNames<D>, N>]?: never };
}[RecordNames<D>];
type NewForBuyer<F extends Fields, O> = Simplify<
  New<F> & (O extends true ? { readonly accountId?: string } : unknown)
>;
export type RecordNames<D extends Collections> = {
  [N in keyof D]: D[N] extends Collection<"records", any, any, any> ? N : never;
}[keyof D];
/** New records, by collection. In one with `owned: true` they belong to the visitor, unless you pass `accountId`. */
export type NewRecords<D extends Collections> = {
  readonly [N in RecordNames<D>]?: D[N] extends Collection<any, infer F, any, infer O>
    ? NewForBuyer<F, O> | readonly NewForBuyer<F, O>[]
    : never;
};

/** The type of what a collection returns, as in `RecordOf<typeof site.data.bookings>`. */
export type RecordOf<Client, Options extends { withPrivate?: boolean } = {}> = Client extends {
  readonly [reads]?: { readonly of: infer C; readonly language: infer L };
}
  ? ReadOne<C, Options extends { withPrivate: true } ? true : false, L>
  : never;

/**
 * The type of what `site.batch` gives its function, as in `BatchOf<typeof site>`. For a function that
 * adds its own changes to a batch.
 */
export type BatchOf<Site> = Site extends {
  batch(changes: (data: infer Data) => never): Promise<never>;
}
  ? Data
  : never;

/**
 * The type of what `update` takes, as in `ChangesOf<typeof site.data.bookings>`. For a function that
 * gets the changes from somewhere else.
 */
export type ChangesOf<Client> = Client extends { readonly [reads]?: { readonly of: infer C } }
  ? C extends Collection<"records" | "form", infer F, any, any>
    ? Changes<F>
    : never
  : never;

/** Records by collection. The ones without any are empty lists. */
export type RecordLists<D extends Collections, L> = {
  readonly [N in RecordNames<D>]: readonly ReadOne<D[N], true, L>[];
};
