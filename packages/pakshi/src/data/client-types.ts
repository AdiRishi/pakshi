import type {
  Unavailable,
  Wrong,
  Say,
  Left,
  Collection,
  Collections,
  Checked,
  ExactKey,
  Filters,
  Included,
  KeyOf,
  ReadOne,
  UpsertKey,
  WhereOf,
  Without,
  Changes,
  New,
  Simplify,
  Fields,
  OtherNames,
} from "@repo/module/site";

import type { otherWrites } from "./client.ts";
import type { Args, Differs, One, PricedIn, Reads, reads, With } from "./reads.ts";

type LeftOf<C> = C extends Collection<any, infer F, any, infer O, infer Q> ? Left<F, Q, O> : never;

interface ContentClient<D extends Collections, N extends keyof D, All, L, Needs, Cur> extends Reads<
  D,
  N,
  All,
  L,
  Needs,
  Cur
> {
  /** How much more staff can plan, by the collection's `capacity`. */
  readonly left: LeftOf<D[N]>;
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

interface RecordsClient<D extends Collections, N extends keyof D, F extends Fields, O, All, L, Cur>
  extends Reads<D, N, All, L, false, Cur>, Writes<D[N], F, O, false, L> {
  /**
   * How many places are left, by the collection's `capacity`. With several rules it is what one
   * more record may take: 0 if any of them is full, and otherwise the fewest that `counts` leaves,
   * or the smallest number if none has `counts`. For a period it is the fewest at any moment in it.
   * Places that are held while someone pays are taken. `site.data` leaves out those that the visitor
   * holds, so somebody who goes back from the payment page can choose the same again. Use it in a
   * page, and `site.system.data` in a handler. Many calls at once are one query. If a rule has a `name`, `left("bus")` and `left("tables", { tableId })` ask
   * about that one alone.
   */
  readonly left: LeftOf<D[N]>;
  /** The same methods, for the visitor's own records only. Someone else's is `null`. */
  readonly mine: O extends true ? Mine<D, N, F, O, All, L, Cur> : Unavailable<Say<"notOwned">>;
}
/** Only the records of the visitor. Anyone who isn't signed in goes to the sign-in page. */
export interface Mine<D extends Collections, N extends keyof D, F extends Fields, O, All, L, Cur>
  extends
    Reads<
      D,
      N,
      All,
      L,
      false,
      Cur,
      Without<KeyOf<D[N]>, "accountId">,
      Omit<Filters<D, D[N]>, "accountId">
    >,
    Writes<D[N], F, O, true, L> {}

export type DataClient<D extends Collections, Account, L, Needs> = {
  readonly [N in keyof D]: D[N] extends Collection<infer M, infer F, any, infer O>
    ? M extends "content"
      ? ContentClient<D, N, Included<D, D[N], Account, L>, L, Needs, PricedIn<D>>
      : M extends "single"
        ? SingleClient<
            D[N],
            Included<D, D[N], Account, L>,
            L,
            Needs extends true ? Differs<D[N]> : false,
            PricedIn<D>
          >
        : RecordsClient<D, N, F, O, Included<D, D[N], Account, L>, L, PricedIn<D>>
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
