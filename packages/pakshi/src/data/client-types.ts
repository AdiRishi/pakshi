import type {
  Actor,
  Approved,
  Latest,
  Problem,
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
  Others,
  EventEntry,
  ReadOne,
  Revision,
  Rule,
  UpsertKey,
  WhereOf,
  Changes,
  DraftRead,
  DraftValues,
  New,
  Simplify,
  Fields,
} from "@repo/module/site";

import type {
  Everything,
  FieldsOf,
  Find,
  InLanguage,
  Flag,
  ListOptions,
  One,
  Page,
  Paged,
  PricedIn,
  ReadArgs,
  Reads,
  reads,
  With,
} from "./reads.ts";

type LeftOf<C> = C extends Collection ? Left<C["fields"], C["capacity"], C["owned"]> : never;

/** What somebody has written so far. Unfinished fields are `null`. Lists and blocks can be empty. */
type Draft<F extends Fields, P extends boolean, Whole extends boolean = true> = Simplify<
  { readonly id: string } & DraftRead<F, P, Whole>
>;

/**
 * Every entry as staff see it in Studio, whether it is online or not. Your code writes drafts here,
 * and only staff publish them.
 */
interface DraftsClient<D extends Collections, N extends keyof D, F extends Fields, L> {
  /**
   * Writes a draft in one language. It may be unfinished. With a `key`, the same call again changes
   * the same draft, as in `{ key: `press:${id}` }`, also in another language. Refusals: "invalid",
   * and "condition" once staff have written in the draft of that key, or deleted it.
   */
  create<const Options extends object | undefined = object>(
    values: DraftValues<F>,
    ...args: ReadArgs<Options, InLanguage<L> & { key?: string } & AlsoPrivate>
  ): Promise<Draft<F, Flag<Options, "withPrivate">>>;
  /**
   * Changes a draft in one language, also one that staff wrote. Studio keeps theirs as an earlier
   * version. What is online stays as it is. Refusals: "invalid" and "not_found".
   */
  update<const Options extends object | undefined = object>(
    id: string,
    changes: DraftValues<F>,
    ...args: ReadArgs<Options, InLanguage<L> & AlsoPrivate>
  ): Promise<Draft<F, Flag<Options, "withPrivate">>>;
  /** One draft, by its ID or by the `key` that your code gave it. */
  get<const Options extends object | undefined = object>(
    by: { readonly id: string } | { readonly key: string },
    ...args: ReadArgs<Options, InLanguage<L> & AlsoPrivate>
  ): Promise<Draft<F, Flag<Options, "withPrivate">> | null>;
  /** The ones that staff or your code changed last come first. A long text comes without its end. */
  list<const W extends Filters<D, D[N], "business">, const Options>(
    options: ListOptions<
      Options,
      InLanguage<L> &
        Find<D[N], Filters<D, D[N], "business">, W, Options> &
        Paged<Options> &
        AlsoPrivate
    >,
  ): Promise<Page<Draft<F, Flag<Options, "withPrivate">, false>, Flag<Options, "total">>>;
  /** All of them: `await` it for a list, or loop over it with `for await`. */
  all<
    const W extends Filters<D, D[N], "business">,
    const Options extends object | undefined = object,
  >(
    ...args: ReadArgs<
      Options,
      InLanguage<L> & Find<D[N], Filters<D, D[N], "business">, W, Options> & AlsoPrivate
    >
  ): Everything<Draft<F, Flag<Options, "withPrivate">, false>>;
  /**
   * Deletes a draft that isn't online or planned. Staff can bring it back for 30 days. Refusals:
   * "not_found", and "condition" if visitors see it.
   */
  delete(id: string): Promise<void>;
}
/** The same for a single, which always exists. */
interface DraftClient<F extends Fields, L> {
  /** Changes the draft in one language. Studio keeps the one of somebody else as an earlier version. */
  update<const Options extends object | undefined = object>(
    changes: DraftValues<F>,
    ...args: ReadArgs<Options, InLanguage<L> & AlsoPrivate>
  ): Promise<Draft<F, Flag<Options, "withPrivate">>>;
  /** `null` until somebody writes the first word. */
  get<const Options extends object | undefined = object>(
    ...args: ReadArgs<Options, InLanguage<L> & AlsoPrivate>
  ): Promise<Draft<F, Flag<Options, "withPrivate">> | null>;
}

interface ContentClient<D extends Collections, N extends keyof D, A, All, L, Cur> extends Reads<
  D,
  D[N],
  A,
  All,
  L,
  Cur
> {
  /** How much more staff can plan, by the collection's `capacity`. */
  readonly left: LeftOf<D[N]>;
  readonly drafts: A extends "business"
    ? DraftsClient<D, N, FieldsOf<D[N]>, L>
    : Unavailable<Say<"draftsOfVisitor">>;
  readonly create: Wrong<Say<"createContent">>;
  readonly update: Wrong<Say<"changeContent">>;
  readonly upsert: Wrong<Say<"changeContent">>;
  readonly delete: Wrong<Say<"deleteContent">>;
}

interface SingleClient<C, A, All, L, Cur> {
  readonly [reads]?: { readonly of: C; readonly language: L };
  readonly drafts: A extends "business"
    ? DraftClient<FieldsOf<C>, L>
    : Unavailable<Say<"draftsOfVisitor">>;
  /**
   * Before staff first publish it, a field has its default, and `null` if it has none. So a page
   * shows nothing for what is `null`, or says that it comes soon. Published in one language, it has
   * the fields that aren't translated in every language.
   */
  get<P extends boolean = false, const Options extends object | undefined = object>(
    ...args: ReadArgs<
      Options,
      One<C, All, P, Cur, L, Options, true> &
        (A extends "visitor"
          ? {
              withPrivate?: Problem<"Nobody gets access to a single(), so a page never has its private fields. Read them with site.system.data.">;
            }
          : unknown)
    >
  ): Promise<With<C, A, All, Options, L, true>>;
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
type NewOf<F extends Fields, O, A> = Simplify<
  New<F> &
    (O extends true
      ? A extends "visitor"
        ? {
            readonly accountId?: Problem<"In a page, the record belongs to the visitor already. Remove accountId, or write for somebody else with site.system.data.">;
          }
        : { readonly accountId: string }
      : unknown)
>;

type AlsoPrivate = {
  /** Adds the fields marked `private` to the answer, such as the private link of a new record. */
  withPrivate?: boolean | undefined;
};

/** Each of these returns the saved record. If nothing was saved, it throws a `Refusal`, so you can't miss it. */
interface Writes<C, F extends Fields, O, A, L> {
  /** Refusals: "invalid", "out_of_range", "duplicate", "full". */
  create<const Options extends object | undefined = object>(
    values: NewOf<F, O, A>,
    ...args: ReadArgs<Options, GivenId & AlsoPrivate>
  ): Promise<ReadOne<C, Flag<Options, "withPrivate">, L>>;
  /**
   * Pass the record or its `{ id, version }` to keep saved choices and amounts in a replacement.
   * New values must still be available. On a "condition" refusal, reload and reconcile the changes.
   */
  update<const Options extends object | undefined = object>(
    record: Revision,
    changes: Changes<F, "edit">,
    ...args: ReadArgs<Options, AlsoPrivate & { if?: never }>
  ): Promise<ReadOne<C, Flag<Options, "withPrivate">, L>>;
  /** Fields that you leave out stay as they are. Refusals: those of `create`, "not_found" and "condition". */
  update<const W extends WhereOf<C>, const Options extends object | undefined = object>(
    id: string,
    changes: Changes<F>,
    ...args: ReadArgs<Options, Condition<C, W> & AlsoPrivate>
  ): Promise<ReadOne<C, Flag<Options, "withPrivate">, L>>;
  /**
   * Changes the record that has this key, or creates it. In a page it never touches anyone else's: that
   * is "duplicate". Safe to repeat. Refusals: "invalid", "out_of_range", "duplicate" on
   * another rule or if someone is paying for this one, "full".
   */
  upsert<const K extends UpsertKey<C, A>, const Options extends object | undefined = object>(
    key: K & ExactKey<K, UpsertKey<C, A>>,
    values: Omit<NewOf<F, O, A>, keyof K>,
    ...args: ReadArgs<Options, AlsoPrivate>
  ): Promise<ReadOne<C, Flag<Options, "withPrivate">, L>>;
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

interface RecordsClient<
  D extends Collections,
  N extends keyof D,
  F extends Fields,
  O,
  A,
  All,
  L,
  Cur,
>
  extends Reads<D, D[N], A, All, L, Cur>, Writes<D[N], F, O, A, L> {
  /**
   * How many places are left, by the collection's `capacity`. With several rules it is what one
   * more record may take: 0 if any of them is full, and otherwise the fewest that `counts` leaves,
   * or the smallest number if none has `counts`. For a period it is the fewest at any moment in it.
   * Places that are held while someone pays are taken. `site.data` leaves out those that the visitor
   * holds, so somebody who goes back from the payment page can choose the same again. Use it in a
   * page, and `site.system.data` in a handler. If a rule has a `name`, `left("bus")` and
   * `left("tables", { tableId })` ask about that one alone.
   *
   * Use `Promise.all` to check a calendar. Concurrent checks of the same collection and rule
   * share a Runtime request in batches. A booking still checks capacity when it saves.
   */
  readonly left: LeftOf<D[N]>;
}
/** A private link's token, as in `{ link: token }`. */
type LinkKey<F extends Fields> = {
  [K in keyof F]: F[K] extends { kind: "privateLink" } ? { readonly [Q in K]: string } : never;
}[keyof F];
/** Records without an owner that name their readers. */
interface SharedRecords<D extends Collections, N extends keyof D, All, L, Cur> extends Reads<
  D,
  D[N],
  "visitor",
  All,
  L,
  Cur
> {
  readonly left: LeftOf<D[N]>;
  readonly create: Wrong<OnlyBusinessWrites<N>>;
  readonly update: Wrong<OnlyBusinessWrites<N>>;
  readonly upsert: Wrong<OnlyBusinessWrites<N>>;
  readonly delete: Wrong<OnlyBusinessWrites<N>>;
}
type OnlyBusinessWrites<N> =
  `${N & string} has no owner, so only the business writes its records. Use site.system.data.${N & string}. Add owned: true if each one belongs to the visitor who made it.`;
type OnlyBusiness<N> =
  `${N & string} has no owner, so only the business reaches its records. Use site.system.data.${N & string}, and return only what this visitor may see. Add owned: true if each one belongs to the visitor who made it.`;
/** What a page can do with records that aren't the visitor's: ask how many places are left. */
interface OthersRecords<C, N> {
  /** How many places are left for this visitor, as for a collection of their own. */
  readonly left: LeftOf<C>;
  readonly get: Wrong<OnlyBusiness<N>>;
  readonly list: Wrong<OnlyBusiness<N>>;
  readonly all: Wrong<OnlyBusiness<N>>;
  readonly count: Wrong<OnlyBusiness<N>>;
  readonly sum: Wrong<OnlyBusiness<N>>;
  readonly create: Wrong<OnlyBusiness<N>>;
  readonly update: Wrong<OnlyBusiness<N>>;
  readonly upsert: Wrong<OnlyBusiness<N>>;
  readonly delete: Wrong<OnlyBusiness<N>>;
}
/** Whoever holds the private link also reads the record. */
type LinkClient<D extends Collections, N extends keyof D, F extends Fields, All, L, Cur> = Pick<
  Reads<D, D[N], "visitor", All, L, Cur, LinkKey<F>, Filters<D, D[N], "visitor">>,
  "get"
> &
  Omit<OthersRecords<D[N], N>, "get">;
type VisitorsClient<
  D extends Collections,
  N extends keyof D,
  M,
  F extends Fields,
  O,
  All,
  L,
> = M extends "form"
  ? Unavailable<Say<"formsAreRead">>
  : O extends true
    ? RecordsClient<D, N, F, true, "visitor", All, L, PricedIn<D>>
    : D[N] extends { readonly shared: true }
      ? SharedRecords<D, N, All, L, PricedIn<D>>
      : [LinkKey<F>] extends [never]
        ? OthersRecords<D[N], N>
        : LinkClient<D, N, F, All, L, PricedIn<D>>;

/**
 * Records that staff approve. Everybody reads the approved versions, and `latest` has what the owner
 * wrote last.
 */
interface ModeratedReads<
  D extends Collections,
  C,
  More extends Others,
  A extends Actor,
  L,
  Cur,
> extends Reads<D, Approved<C, A>, A, Included<D, Approved<C, A>, More, L, A>, L, Cur> {
  readonly left: LeftOf<C>;
}
interface ModeratedRecords<
  D extends Collections,
  C,
  F extends Fields,
  O,
  More extends Others,
  A extends Actor,
  L,
  Cur,
>
  extends ModeratedReads<D, C, More, A, L, Cur>, Writes<Latest<C>, F, O, A, L> {
  readonly latest: LatestReads<D, C, More, A, L, Cur>;
}
/** The visitor's own, or everybody's with `site.system`, whether they wait or not. Each says so in `moderation`. */
type LatestReads<D extends Collections, C, More extends Others, A extends Actor, L, Cur> = Reads<
  D,
  Latest<C>,
  A,
  Included<D, Latest<C>, More, L, A>,
  L,
  Cur
>;
/** Approved records without an owner, which only the business writes. */
interface OthersApproved<
  D extends Collections,
  N extends keyof D,
  More extends Others,
  L,
  Cur,
> extends ModeratedReads<D, D[N], More, "visitor", L, Cur> {
  readonly create: Wrong<OnlyBusinessWrites<N>>;
  readonly update: Wrong<OnlyBusinessWrites<N>>;
  readonly upsert: Wrong<OnlyBusinessWrites<N>>;
  readonly delete: Wrong<OnlyBusinessWrites<N>>;
  readonly latest: D[N] extends { readonly shared: true }
    ? LatestReads<D, D[N], More, "visitor", L, Cur>
    : Unavailable<OnlyBusiness<N>>;
}
type ModeratedClient<
  D extends Collections,
  N extends keyof D,
  F extends Fields,
  O,
  A extends Actor,
  More extends Others,
  L,
> = true extends O | (A extends "business" ? true : false)
  ? ModeratedRecords<D, D[N], F, O, More, A, L, PricedIn<D>>
  : OthersApproved<D, N, More, L, PricedIn<D>>;

export type DataClient<D extends Collections, A extends Actor, More extends Others, L> = {
  readonly [N in keyof D]: D[N] extends Collection<infer M, infer F, readonly Rule[], infer O>
    ? D[N] extends { readonly moderated: true }
      ? ModeratedClient<D, N, F, O, A, More, L>
      : ClientOf<D, N, M, F, O, A, Included<D, D[N], More, L, A>, L>
    : never;
};
type ClientOf<
  D extends Collections,
  N extends keyof D,
  M,
  F extends Fields,
  O,
  A extends Actor,
  All,
  L,
> = M extends "content"
  ? ContentClient<D, N, A, All, L, PricedIn<D>>
  : M extends "single"
    ? SingleClient<D[N], A, All, L, PricedIn<D>>
    : A extends "business"
      ? RecordsClient<D, N, F, O, A, All, L, PricedIn<D>>
      : VisitorsClient<D, N, M, F, O, All, L>;

/** Writes inside `site.batch`. Nothing is saved until the end, and there are no reads. */
interface BatchWrites<C, F extends Fields, O, A> {
  /** Returns the ID it will have, so that later writes can point at it. */
  create(values: NewOf<F, O, A>, options?: GivenId): string;
  /** Refuses the whole batch with "condition" if the record has changed. */
  update(record: Revision, changes: Changes<F, "edit">): void;
  update<const W extends WhereOf<C>>(
    id: string,
    changes: Changes<F>,
    options?: Condition<C, W>,
  ): void;
  upsert<const K extends UpsertKey<C, A>>(
    key: K & ExactKey<K, UpsertKey<C, A>>,
    values: Omit<NewOf<F, O, A>, keyof K>,
  ): void;
  delete<const W extends WhereOf<C>>(id: string, options?: Condition<C, W> & Forever): void;
}
interface ContentInBatch {
  readonly create: Wrong<Say<"changeContent">>;
  readonly update: Wrong<Say<"changeContent">>;
  readonly upsert: Wrong<Say<"changeContent">>;
  readonly delete: Wrong<Say<"changeContent">>;
}
export type BatchClient<D extends Collections, A extends Actor> = {
  readonly [N in keyof D]: D[N] extends Collection<infer M, infer F, readonly Rule[], infer O>
    ? M extends "records" | "form"
      ? A extends "business"
        ? BatchWrites<D[N], F, O, A>
        : O extends true
          ? BatchWrites<D[N], F, O, A>
          : Unavailable<OnlyBusiness<N>>
      : ContentInBatch
    : never;
};

/** One collection, with one record. */
export type OneNewRecord<D extends Collections> = {
  [N in RecordNames<D>]: {
    readonly [K in N]: NewForBuyer<D[N]> & { readonly [Symbol.iterator]?: never };
  } & { readonly [K in Exclude<RecordNames<D>, N>]?: never };
}[RecordNames<D>];
type NewForBuyer<C> =
  C extends Collection<"records", infer F, readonly Rule[], infer O>
    ? Simplify<New<F> & (O extends true ? { readonly accountId?: string } : unknown)>
    : never;
export type RecordNames<D extends Collections> = {
  [N in keyof D]: D[N] extends Collection<"records"> ? N : never;
}[keyof D];
/** New records, by collection. In one with `owned: true` they belong to the visitor, unless you pass `accountId`. */
export type NewRecords<D extends Collections> = {
  readonly [N in RecordNames<D>]?: NewForBuyer<D[N]> | readonly NewForBuyer<D[N]>[];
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
 * The changes for `update(id, changes)`, as in `ChangesOf<typeof site.data.bookings>`. For a function that
 * gets the changes from somewhere else.
 */
export type ChangesOf<Client> = Client extends { readonly [reads]?: { readonly of: infer C } }
  ? C extends Collection<"records" | "form", infer F>
    ? Changes<F>
    : never
  : never;

/** Records by collection. The ones without any are empty lists. */
export type RecordLists<D extends Collections> = {
  readonly [N in RecordNames<D>]: readonly EventEntry<D[N]>[];
};
