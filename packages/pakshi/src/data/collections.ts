import type { CapacityRule as RuleDefinition, Fields as FieldDefinitions } from "@repo/definition";

import type { Problem } from "../advice.ts";
import type { CapacityProblems, CapacityRule } from "./capacity.ts";
import type { Where } from "./field-values.ts";
import type { Field, Fields } from "./fields.ts";
import type { ValueObject } from "./value.ts";

export type Rule = string | readonly string[];

/** `made` says who writes: staff, your code or visitors. It decides which methods exist. */
export interface Collection<
  Made extends "content" | "single" | "records" | "form",
  F extends Fields,
  Unique extends readonly Rule[],
  Owned extends boolean,
  Capacity = {},
  Staff extends string = string,
  HasPage extends boolean = boolean,
> {
  readonly made: Made;
  readonly fields: F;
  readonly unique: Unique;
  readonly owned: Owned;
  readonly capacity: Capacity;
  readonly staff: Staff;
  readonly hasPage: HasPage;
}
/** Leaves `unique`, `owned` and `capacity` out, for the same reason as in `Fields`. */
export type Collections = {
  readonly [name: string]: {
    readonly made: "content" | "single" | "records" | "form";
    readonly fields: Fields;
  };
};

type WrittenRule = Omit<RuleDefinition, "when"> & { readonly when?: ValueObject };

/** A collection as the functions below keep it. The type of each one says which options it takes. */
export interface CollectionOptions {
  readonly made: "content" | "single" | "records" | "form";
  readonly label?: string;
  readonly path?: string;
  readonly fields: FieldDefinitions;
  readonly showIf?: { readonly [field: string]: ValueObject };
  readonly capacity?: WrittenRule | readonly WrittenRule[];
  readonly unique?: readonly Rule[];
  readonly indexes?: readonly Rule[];
  readonly owned?: boolean;
  readonly whenAccountDeleted?: "refuse" | "refuseIfUsed";
  readonly staff?: "edit" | "read" | "hidden";
  readonly waiting?: ValueObject;
  readonly staffQuestions?: boolean;
  readonly notify?: "staff" | readonly string[];
}

export type Scalar<F extends Fields> = keyof Where<F> & string;
export type OwnedName<O> = O extends true ? "accountId" : never;
type ShowIf<F extends Fields> = {
  readonly [K in keyof F]?: F[K] extends { optional: true }
    ? Where<Omit<F, K>>
    : Problem<`${K & string} reads as null while it's hidden, so it must be optional.`>;
};
export type NumberName<F extends Fields> = {
  [K in keyof F]: F[K] extends { kind: "number"; optional: false; whole: true } ? K : never;
}[keyof F] &
  string;
/** One value that can be compared: no lists, and no money. */
type Single<F extends Fields> = {
  [K in Scalar<F>]: F[K] extends Field<infer Kind, infer V, any, any, any, any, any>
    ? Kind extends "money"
      ? never
      : V extends readonly unknown[]
        ? never
        : K
    : never;
}[Scalar<F>];
/** What `per` can name: a value that every record has, or a reference that may be empty. */
export type PerName<F extends Fields> = {
  [K in Single<F>]: F[K] extends { optional: false } | { kind: "reference" } ? K : never;
}[Single<F>];

const keep = (made: CollectionOptions["made"], options: { readonly fields: Fields }) =>
  // SAFETY: A collection is its options as data. What else is in its type, such as `hasPage`, is
  // only there for the compiler, and nothing reads it when the site runs.
  ({ ...options, made }) as never;

/**
 * STAFF write these in Studio: articles, team members, events. Every entry has drafts, history and
 * a publish date. Your code reads what is published, and nothing else.
 */
export function content<
  const F extends Fields,
  const G extends `/${string}` = never,
  const Q extends CapacityRule | readonly [CapacityRule, ...CapacityRule[]] = {},
>(options: {
  label?: string;
  /**
   * The page that shows one entry, as in "/events/$slug". It gives you previews, `url`, `seo` and the
   * sitemap. When staff change the address of a published entry, the old one leads to the new one.
   */
  path?: G;
  fields: F;
  /** Fields that staff see only when others have these values, as in `{ venue: { kind: "In person" } }`. They must be optional, and read as `null` when hidden. */
  showIf?: ShowIf<F>;
  /**
   * The most that staff can plan, such as one film at a time in a hall. Studio refuses to publish what
   * doesn't fit, and names what is in the way. The rules are those of `records()`.
   */
  capacity?: Q & CapacityProblems<F, Q, false>;
  indexes?: readonly (Scalar<F> | readonly Scalar<F>[])[];
}): Collection<"content", F, [], false, Q, string, [G] extends [never] ? false : true>;
export function content(options: { readonly fields: Fields }) {
  return keep("content", options);
}

/** One entry that always exists, which STAFF write in Studio: the homepage, opening hours. */
export function single<const F extends Fields, const G extends `/${string}` = never>(options: {
  label?: string;
  /** The page that shows it. It gives you previews, `url`, `seo` and the sitemap. */
  path?: G;
  fields: F;
  /** Fields that staff see only when others have these values, as in `{ venue: { kind: "In person" } }`. They must be optional, and read as `null` when hidden. */
  showIf?: ShowIf<F>;
}): Collection<"single", F, [], false, {}, string, [G] extends [never] ? false : true>;
export function single(options: { readonly fields: Fields }) {
  return keep("single", options);
}

/** YOUR CODE writes these: bookings, replies, votes. Staff can see them in Studio, and change them unless you say no. */
export function records<
  const F extends Fields,
  const U extends readonly (
    | Single<F>
    | OwnedName<O>
    | readonly [Single<F> | OwnedName<O>, ...(Single<F> | OwnedName<O>)[]]
  )[] = [],
  const O extends boolean = false,
  const Q extends CapacityRule | readonly [CapacityRule, ...CapacityRule[]] = {},
  const V extends "edit" | "read" | "hidden" = "edit",
>(options: {
  label?: string;
  fields: F;
  /**
   * Each record belongs to an account. It gets `accountId`, and `site.data.<name>.mine` reads and
   * writes only the records of the visitor. Pakshi deletes them with the account.
   */
  owned?: O;
  /**
   * With "refuse", nobody can delete an account while it has such a record: a tool that is still on
   * loan. Whoever tries reads that there is something left in this collection, by its `label`. With
   * "refuseIfUsed", the account only stays while a reference with `whenDeleted: "refuse"` points at
   * such a record, or at what `whenDeleted: "delete"` deletes with it. Without either, the account
   * and its records always go, whatever points at them.
   */
  whenAccountDeleted?: O extends true
    ? "refuse" | "refuseIfUsed"
    : Problem<"These records belong to no account. Add owned: true.">;
  /** What no two records may share, as in `["email", ["roomId", "day"]]`. `get` and `upsert` can find a record by it. */
  unique?: U;
  /**
   * The most that fits, such as the places in a class. It holds when many people save at once. Every
   * record takes its place until it is deleted, unless `when` leaves it out.
   *
   * - `{ max: { classId: "places" } }`: for each class, the number that staff put in its `places`.
   * - `{ max: 3, per: ["day"] }`: three on each day.
   *   With `owned: true`, `accountId` can be in it: `per: ["accountId", "month"]`.
   *   A record whose reference in `per` is empty takes no place in that rule: a lesson online needs no room.
   * - `{ max: { dormId: "beds" }, during: ["arrives", "leaves"], counts: "people" }`: at no moment
   *   more than the beds. The last day is free for the next guest. `during` takes two dates or two
   *   times. A record takes as many beds as its `people`. Without `counts`, it takes one.
   *
   * Several rules go in a list, and all of them hold: `[{ max: 1, per: ["teacherId"], during }, { max: 2, during }]`
   * is a teacher who can't be in two places, and a hall that fits two lessons. Give them a `name`, as in
   * `{ name: "bus", max: 48 }`, and a refusal has it as `rule`, and `left("bus")` asks about one.
   *
   * `when` says which ones take a place, as in `{ max: 1, during, when: { format: "In the hall" } }`. The
   * others take none.
   *
   * A record always takes something: a period that ends when it starts, or a count below 1, is
   * refused as "invalid". A day's hire is `from: "2027-06-05", until: "2027-06-06"`.
   */
  capacity?: Q & CapacityProblems<F, Q, O>;
  /** Fields that you filter or sort by, and lists of fields that you use together. Without one, a large collection gets slow. */
  indexes?: readonly (
    | Scalar<F>
    | OwnedName<O>
    | "createdAt"
    | "updatedAt"
    | readonly (Scalar<F> | OwnedName<O> | "createdAt" | "updatedAt")[]
  )[];
  /** What staff may do in Studio. The default is "edit". */
  staff?: V;
  /**
   * The records that staff still have to do something with, as in `{ status: "Needs a yes" }` or
   * `{ packed: false }`. Studio counts them on its first page and in the menu, and its list has the
   * options of that field as tabs. Change the field when it's done, and the record leaves the count.
   */
  waiting?: Where<F> &
    (V extends "hidden"
      ? Problem<'staff: "hidden" keeps staff from seeing these records, so nobody would find what waits. Remove one of the two.'>
      : unknown);
}): Collection<"records", F, U, O, Q, V>;
export function records(options: { readonly fields: Fields }) {
  return keep("records", options);
}

/** VISITORS write these from a page, with `<Form to="enquiries">`: contact, sign-up, feedback. Pakshi stops spam. */
export function form<
  const F extends Fields,
  const Q extends boolean = false,
  const T extends "staff" | readonly string[] = never,
>(options: {
  label?: string;
  /** The questions that your code or page needs. Staff can't change these. */
  fields: F &
    (Q extends true
      ? {
          readonly answers?: Problem<"Pakshi keeps the answers to staff's questions here. Choose another name.">;
        }
      : unknown);
  /** Staff can add questions of their own in Studio. `<Form>` shows them, and each record has `answers`. */
  staffQuestions?: Q;
  /** Who gets an email about each one. It needs `email` in the definition. */
  notify?: T;
}): Collection<"form", Q extends true ? F & { readonly answers: AnswersField } : F, [], false> & {
  readonly notifies: [T] extends [never] ? false : true;
};
export function form(options: { readonly fields: Fields }) {
  return keep("form", options);
}

/** What a visitor answered to the questions that staff added. */
type AnswersField = Field<
  "answers",
  readonly { readonly question: string; readonly answer: string }[],
  never,
  false,
  true,
  false
>;
