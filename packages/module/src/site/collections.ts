import type {
  CapacityRule as RuleDefinition,
  Fields as FieldDefinitions,
  OwnName,
  RecordsView,
  TableFieldKind,
} from "@repo/definition";

import type { Problem } from "./advice.ts";
import type { CapacityProblems, CapacityRule } from "./capacity.ts";
import type { Where } from "./field-values.ts";
import type { Field, Fields, ReferenceField } from "./fields.ts";
import type { ValueObject } from "./value.ts";

export type Rule = string | readonly string[];

/** `made` says who writes: staff, your code or visitors. It decides which methods exist. */
export interface Collection<
  M extends Made = Made,
  F extends Fields = Fields,
  Unique extends readonly Rule[] = readonly Rule[],
  Owned extends boolean = boolean,
  Capacity = {},
  Staff extends string = string,
  HasPage extends boolean = boolean,
  /** True when the records stay after their account is deleted, so that `accountId` can be `null`. */
  Kept extends boolean = boolean,
  /** True when `readers` names people beside the owner. */
  Shared extends boolean = boolean,
  /** True when everybody reads what staff have approved, and `"latest"` for the versions of `.latest`. */
  Moderated extends boolean | "latest" = boolean | "latest",
> {
  readonly made: M;
  readonly fields: F;
  readonly unique: Unique;
  readonly owned: Owned;
  readonly capacity: Capacity;
  readonly staff: Staff;
  readonly hasPage: HasPage;
  readonly kept: Kept;
  readonly shared: Shared;
  readonly moderated: Moderated;
}
export type Made = "content" | "single" | "records" | "form";

/** Leaves `unique`, `owned` and `capacity` out, for the same reason as in `Fields`. */
export type Collections = {
  readonly [name: string]: {
    readonly made: Made;
    readonly fields: Fields;
  };
};

type WrittenRule = Omit<RuleDefinition, "where"> & { readonly where?: ValueObject | "all" };

/** A collection as the functions below keep it. The type of each one says which options it takes. */
export interface CollectionOptions {
  readonly made: Made;
  readonly label?: string;
  readonly path?: string;
  readonly fields: FieldDefinitions;
  readonly showIf?: { readonly [field: string]: ValueObject };
  readonly capacity?: WrittenRule | readonly WrittenRule[];
  readonly unique?: readonly Rule[];
  readonly indexes?: readonly Rule[];
  readonly staffScope?: string;
  readonly owned?: boolean;
  readonly whenAccountDeleted?: WhenAccountDeleted;
  readonly readers?: readonly string[];
  readonly moderated?: boolean | { readonly except: readonly string[] };
  readonly staff?: "edit" | "read" | "hidden";
  readonly todo?: ValueObject;
  readonly views?: readonly RecordsView[];
  readonly turnstile?: boolean;
  readonly staffQuestions?: boolean;
  readonly notify?: "staff" | readonly string[];
  readonly reply?: string;
  readonly retain?: Retain;
}

type Retain = `${number} ${"day" | "month" | "year"}${"" | "s"}`;

type WhenAccountDeleted = "delete" | "keep" | "refuse" | "refuseIfUsed";
export type Scalar<F extends Fields> = keyof Where<F> & string;
export type OwnedName<O> = O extends true ? "accountId" : never;

type TableKey<F extends Fields, OmitField = never> = {
  [K in keyof F]: F[K] extends { staff: "hidden" } | OmitField
    ? never
    : F[K] extends { kind: TableFieldKind }
      ? K
      : never;
}[keyof F] &
  string;
type TableView<Key extends string> = "table" | { readonly table: readonly [Key, ...Key[]] };

/** Fields of these kinds with one value, which staff see. */
type Seen<F extends Fields, Kinds> = {
  [K in Single<F>]: F[K] extends { staff: "hidden" }
    ? never
    : F[K] extends { kind: Kinds }
      ? K
      : never;
}[Single<F>];
type ShowIf<F extends Fields> = {
  readonly [K in keyof F]?: F[K] extends { optional: true }
    ? Where<Omit<F, K>>
    : Problem<`${K & string} reads as null while it's hidden, so it must be optional.`>;
};
export type NumberName<F extends Fields> = {
  [K in keyof F]: F[K] extends { kind: "number"; optional: false; whole: true } ? K : never;
}[keyof F] &
  string;
/** The fields that name a person. */
type AccountName<F extends Fields> = {
  [K in keyof F]: F[K] extends { kind: "account" } ? K : never;
}[keyof F] &
  string;
/** One value that can be compared: no lists, and no money. */
type Single<F extends Fields> = {
  [K in Scalar<F>]: F[K] extends Field<infer Kind, infer V, unknown>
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

/** Why nobody could give a field its value. `never` if somebody can. */
type NobodyFills<M extends Made, K, X, Staff> = X extends { staff: "read" | "hidden" }
  ? M extends "content" | "single"
    ? `Only staff write content, so nobody could fill in ${K & string}. Keep it in a collection made with records().`
    : Staff extends "read" | "hidden"
      ? never
      : X extends { optional: true } | { hasDefault: true }
        ? never
        : `Staff can't fill in ${K & string} when they add a record. Give it a default, optional: true, or set staff: "read" on the collection.`
  : never;
/** `visitor` is for what a person may do with their own account, and for what nobody types into a form. */
type WhatVisitorsMay<M extends Made, K, X> = X extends { visitor: "read" | "hidden" }
  ? M extends "form"
    ? X extends { visitor: "read" }
      ? `Nobody sees again what they have sent. Write visitor: "hidden" for ${K & string}, if it is for your staff.`
      : X extends { optional: true } | { hasDefault: true }
        ? never
        : `Nothing is in ${K & string} when the form is sent. Give it a default, or optional: true.`
    : `visitor belongs to a field of accounts or of a form. Remove it from ${K & string}: owned says whose a record is, and staff what staff may do.`
  : never;
type NotInItems<K, X> = X extends { visitor: "read" | "hidden" }
  ? `visitor doesn't work inside a list, a group or a text. Put ${K & string} beside it.`
  : never;
type Special =
  | Date
  | File
  | Blob
  | bigint
  | Map<unknown, unknown>
  | Set<unknown>
  | ((...given: never[]) => void);
type IsSpecial<V> = NonNullable<V> extends infer X ? (X extends Special ? true : never) : never;
/** Whether a value has something that isn't JSON. It looks two levels deep, because a type can hold itself. */
type NotPlain<V> = 0 extends 1 & V
  ? never
  : IsSpecial<V> | (V extends readonly (infer One)[] ? SpecialIn<One> : SpecialIn<V>);
type SpecialIn<V> =
  | IsSpecial<V>
  | (V extends readonly (infer One)[]
      ? IsSpecial<One>
      : V extends string | number
        ? never
        : V extends object
          ? { [K in keyof V]-?: IsSpecial<V[K]> }[keyof V]
          : never);
/** The same as a sentence, for a `field.json`. */
type NotJson<K, X> =
  X extends Field<"json", unknown, infer Input>
    ? [NotPlain<Input>] extends [never]
      ? never
      : `${K & string} keeps plain data, and a Date or a File in it would come back as something else. Write a day as a text, or use field.datetime() or field.file().`
    : never;

/** What the one input that a form has for a field can't send. */
type NotInForm<M extends Made, K, X> = M extends "form"
  ? X extends { kind: "amount" | "price" }
    ? `A form has one input for ${K & string}, so it takes an amount in one currency, as in field.money({ currency: "GBP" }).`
    : X extends { kind: "account" }
      ? `Nobody types the ID of an account into a form. Remove ${K & string}, or write records() from your own code.`
      : never
  : never;
/** Only the first of these, because the second would be wrong advice. */
type JsonProblem<M extends Made, K, X, Staff> = M extends "form"
  ? `Nobody types JSON into a form. Remove ${K & string}, or write records() from your own code.`
  : [NotJson<K, X>] extends [never]
    ? M extends "content" | "single"
      ? NobodyFills<M, K, X, Staff>
      : Staff extends "read" | "hidden"
        ? never
        : X extends { optional: true }
          ? never
          : `Only your code writes ${K & string}, so staff couldn't add a record. Set staff: "read" on the collection, or optional: true here.`
    : NotJson<K, X>;
/** Staff save a list and a text as a whole, so what they don't get would be lost. */
type LostInList<K, X> = X extends { staff: "hidden" }
  ? `${K & string} is hidden from staff inside a list, a group or a text, and staff save that as a whole, so its value would be lost. Put the field beside it.`
  : never;
/** The fields that have a name which Pakshi fills in itself, each with its sentence. */
export type Taken<F, Names> = {
  [K in keyof F]: K extends Names
    ? K extends "language"
      ? "Pakshi has the name language for the one that the texts are in. For anything else, choose another name."
      : `Pakshi already keeps ${K & string} here. Remove it.`
    : never;
}[keyof F];
type InItems<M extends Made, G, Staff, Names> =
  | {
      [K in keyof G]:
        | LostInList<K, G[K]>
        | NotInItems<K, G[K]>
        | NobodyFills<M, K, G[K], Staff>
        | NotJson<K, G[K]>
        | Inside<M, G[K], Staff>;
    }[keyof G]
  | Taken<G, Names>;
/** The same for what is inside a list, a block or a text. */
type Inside<M extends Made, X, Staff> = X extends { fields: infer G extends Fields }
  ? InItems<M, G, Staff, X extends { kind: "group" } ? never : "id">
  : X extends { types: infer B extends Record<string, Fields> }
    ? { [T in keyof B]: InItems<M, B[T], Staff, "id" | "type"> }[keyof B]
    : X extends { kind: "richText"; blocks: infer B extends Record<string, Fields> }
      ? { [T in keyof B]: InItems<M, B[T], Staff, "id"> }[keyof B]
      : never;
/** What is said in a private video is private too. */
type FromWrong<F, K extends keyof F> = F[K] extends {
  kind: "transcript";
  from: infer V extends string;
}
  ? [V] extends [never]
    ? never
    : V extends keyof F
      ? F[V] extends { kind: "file"; private: infer Hidden }
        ? Hidden extends true
          ? F[K] extends { private: true }
            ? never
            : `${V & string} is private, and this would show every word of it. Add private: true.`
          : never
        : `from names the field with the video or the recording. "${V & string}" is something else.`
      : `There is no field "${V & string}" beside this one.`
  : never;
type OneProblem<M extends Made, F, K extends keyof F, HasPage, Staff, StaffAsk> =
  K extends OwnName<M, HasPage>
    ? `Pakshi uses the name ${K & string} itself. Remove the field, or choose another name.`
    : [StaffAsk, K] extends [true, "answers"]
      ? "Pakshi keeps the answers to staff's questions here. Choose another name."
      : OtherProblem<M, F, K, Staff>;
type OtherProblem<M extends Made, F, K extends keyof F, Staff> =
  | (F[K] extends ReferenceField
      ? K extends `${string}Id` | `${string}Ids`
        ? never
        : `Call this field ${K & string}Id. It holds an ID, and include adds ${K & string}.`
      : never)
  | (F[K] extends { kind: "account" }
      ? K extends `${string}Id`
        ? never
        : K extends `${infer One}Ids`
          ? `field.account() names one person. Call it ${One}Id, and for several people make a collection with a record for each.`
          : `Call this field ${K & string}Id. It holds the ID of an account, and include adds ${K & string}.`
      : never)
  | FromWrong<F, K>
  | WhatVisitorsMay<M, K, F[K]>
  | (F[K] extends { kind: "json" }
      ? JsonProblem<M, K, F[K], Staff>
      : NotInForm<M, K, F[K]> | NobodyFills<M, K, F[K], Staff>)
  | Inside<M, F[K], Staff>;
/**
 * Checks each field by itself, so that the compiler points at the field and starts with the sentence.
 * What needs the rest of the site, such as the collection that a reference points at, `defineSite`
 * checks.
 */
export type FieldsOf<M extends Made, F, HasPage, Staff = "edit", StaffAsk = false> = {
  readonly [K in keyof F]: [OneProblem<M, F, K, HasPage, Staff, StaffAsk>] extends [never]
    ? F[K]
    : Problem<OneProblem<M, F, K, HasPage, Staff, StaffAsk>>;
};

/** The options of a collection as they were written. Each builder's own signature checks them. */
type Written = { readonly fields: unknown };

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
  fields: FieldsOf<"content", F, [G] extends [never] ? false : true>;
  /** The initial Studio columns in order. The row title always appears first. */
  views?: readonly [
    TableView<TableKey<NoInfer<F>, { multiline: true } | { kind: "link" } | { recording: false }>>,
  ];
  /** Fields that staff see only when others have these values, as in `{ venue: { kind: "In person" } }`. They must be optional, and read as `null` when hidden. */
  showIf?: ShowIf<NoInfer<F>>;
  /**
   * The most that staff can plan, such as one film at a time in a hall. Studio refuses to publish what
   * doesn't fit, and names what is in the way. The rules are those of `records()`.
   */
  capacity?: Q & CapacityProblems<NoInfer<F>, Q, false>;
  indexes?: readonly (Scalar<F> | readonly Scalar<F>[])[];
}): Collection<"content", F, [], false, Q, string, [G] extends [never] ? false : true>;
export function content(options: Written) {
  return { ...options, made: "content" } as const;
}

/** One entry that always exists, which STAFF write in Studio: the homepage, opening hours. */
export function single<const F extends Fields, const G extends `/${string}` = never>(options: {
  label?: string;
  /** The page that shows it. It gives you previews, `url`, `seo` and the sitemap. */
  path?: G;
  fields: FieldsOf<"single", F, [G] extends [never] ? false : true>;
  /** Fields that staff see only when others have these values, as in `{ venue: { kind: "In person" } }`. They must be optional, and read as `null` when hidden. */
  showIf?: ShowIf<NoInfer<F>>;
}): Collection<"single", F, [], false, {}, string, [G] extends [never] ? false : true>;
export function single(options: Written) {
  return { ...options, made: "single" } as const;
}

type ScopeName<F extends Fields> = {
  [K in keyof F]: F[K] extends ReferenceField<string, false, false, "edit" | "read"> ? K : never;
}[keyof F] &
  string;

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
  const A extends WhenAccountDeleted = never,
  const R extends readonly AccountName<F>[] = [],
  const D extends boolean | { readonly except: readonly (keyof F & string)[] } = false,
  const K extends ScopeName<NoInfer<F>> = never,
>(options: {
  label?: string;
  fields: FieldsOf<"records", F, false, V>;
  /** The required single reference that selects the staff member's role for each record. */
  staffScope?: [O, D, V] extends [false, false, "edit" | "read"] ? K : never;
  /**
   * Each record belongs to an account. It gets `accountId`, and `site.data.<name>` reads and
   * writes only the records of the visitor. `whenAccountDeleted` says what happens to them when the
   * account goes.
   */
  owned?: O &
    ([O] extends [true]
      ? [A] extends [never]
        ? Problem<'Say what happens to these records when their account is deleted. Add whenAccountDeleted: "delete", "keep" or "refuse".'>
        : unknown
      : unknown);
  /**
   * What happens to these records when their account is deleted.
   *
   * - "delete" removes them, whatever points at them: a wish list.
   * - "keep" leaves them without an owner, and `accountId` reads as `null`: orders and invoices,
   *   which the business has to keep.
   * - "refuse" keeps the account while it has such a record: a tool that is still on loan. Whoever
   *   tries reads that there is something left in this collection, by its `label`.
   * - "refuseIfUsed" removes them, and keeps the account only while a reference with
   *   `whenDeleted: "refuse"` points at such a record, or at what `whenDeleted: "delete"` deletes
   *   with it.
   */
  whenAccountDeleted?: A &
    ([O] extends [true]
      ? unknown
      : Problem<"These records belong to no account. Add owned: true.">);
  /**
   * People beside the owner who read a record: the names of `field.account()` fields, as in
   * `readers: ["cookId"]`. In a page, `site.data` then has the record for each of them too, with its
   * private fields and files, but `null` for a `field.privateLink`. Only the owner writes it.
   */
  readers?: R;
  /**
   * Visitors or your code write a record, staff approve it in Studio, and then everybody reads it: a
   * review of a product, a listing that a member wrote. A later change waits in the same way, and
   * everybody goes on reading the approved one. `site.data.<name>` has what is approved, and
   * `site.data.<name>.latest` the visitor's own as they last wrote them, with `moderation`. Fields that
   * may change at once are named in `except`, as in `moderated: { except: ["portionsLeft"] }`.
   */
  moderated?: D &
    (V extends "hidden"
      ? Problem<'staff: "hidden" keeps staff from seeing these records, so nobody could approve one. Remove one of the two.'>
      : unknown);
  /** What no two records may share, as in `["email", ["roomId", "day"]]`. `get` and `upsert` can find a record by it. */
  unique?: U;
  /**
   * The most that fits, such as the places in a class. It holds when many people save at once. Every
   * record takes its place until it is deleted, unless `where` leaves it out.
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
   * `where` says which ones take a place, as in `{ max: 12, where: { status: "booked" } }`. The others
   * take none, so a cancelled booking frees its place. A collection that has a field with options
   * must say it, and `where: "all"` means every record.
   *
   * A record always takes something: a period that ends when it starts, or a count below 1, is
   * refused as "invalid". A day's hire is `from: "2027-06-05", until: "2027-06-06"`.
   */
  capacity?: Q & CapacityProblems<NoInfer<F>, Q, O>;
  /** Fields that you filter or sort by, and lists of fields that you use together. Without one, a large collection gets slow. */
  indexes?: readonly (
    | Scalar<F>
    | OwnedName<O>
    | "createdAt"
    | "updatedAt"
    | readonly (Scalar<F> | OwnedName<O> | "createdAt" | "updatedAt")[]
  )[];
  /**
   * How long a record is kept after it was made, as in "1 year" or "90 days". Pakshi then deletes
   * it for good, with its files, in the night. Use it for what you promised to forget.
   */
  retain?: Retain;
  /** What staff may do in Studio. The default is "edit". */
  staff?: V;
  /**
   * The records that staff still have to do something with, as in `{ status: "Needs a yes" }` or
   * `{ packed: false }`. Studio counts them on its first page and in the menu, and its list has the
   * options of that field as tabs. Change the field when it's done, and the record leaves the count.
   */
  todo?: Where<NoInfer<F>> & {
    readonly [
      K in keyof F as F[K] extends { staff: "hidden" } ? K : never
    ]?: Problem<`Staff can't see ${K &
      string}, so they couldn't find what waits. Name a field that they see.`>;
  } & (V extends "hidden"
      ? Problem<'staff: "hidden" keeps staff from seeing these records, so nobody would find what waits. Remove one of the two.'>
      : unknown);
  /**
   * How staff can look at these records in Studio. The first one opens.
   *
   * - `{ table: ["item", "due", "status"] }`: initial field columns after the row title.
   * - `{ board: "status" }`: a column for each option of a `field.select()`. Staff carry a record from
   *   one to the next, which changes the field.
   * - `{ calendar: "day" }` or `{ calendar: ["startsAt", "endsAt"] }`: by a date or a time.
   *
   * A table is always there. It is the last one, unless you name it: `["table", { board: "status" }]`.
   */
  views?: V extends "hidden"
    ? never
    : readonly (
        | TableView<TableKey<NoInfer<F>>>
        | { readonly board: Seen<NoInfer<F>, "select"> }
        | {
            readonly calendar:
              | Seen<NoInfer<F>, "date" | "datetime">
              | readonly [
                  start: Seen<NoInfer<F>, "date" | "datetime">,
                  end: Seen<NoInfer<F>, "date" | "datetime">,
                ];
          }
      )[];
}): Collection<
  "records",
  F,
  U,
  O,
  Q,
  V,
  boolean,
  [A] extends ["keep"] ? true : false,
  R extends readonly [] ? false : true,
  D extends false ? false : true
> &
  ([K] extends [never] ? {} : { readonly staffScope: K });
export function records(options: Written) {
  return { ...options, made: "records" } as const;
}

/** VISITORS write these from a page, with `<Form to="enquiries">`: contact, sign-up, feedback. Pakshi stops spam. */
export function form<
  const F extends Fields,
  const Q extends boolean = false,
  const T extends "staff" | readonly string[] = never,
  const R extends string = never,
>(options: {
  label?: string;
  /**
   * What a visitor fills in. Staff can't change that, and can't change the answers. A field with
   * `visitor: "hidden"` is for staff, such as whether somebody has answered: they see it and change it
   * in Studio, and what a visitor sends for it is refused. It needs a default or `optional: true`.
   */
  fields: FieldsOf<"form", F, false, "edit", Q>;
  /** The initial Studio columns in order. The row title always appears first. */
  views?: readonly [TableView<TableKey<NoInfer<F>>>];
  /**
   * The answers that staff still have to do something with, as in `{ answered: false }`. Studio counts
   * them on its first page and in the menu. Name a field with `visitor: "hidden"`, because staff can't
   * change what a visitor sent.
   */
  todo?: Where<NoInfer<F>> & {
    readonly [
      K in keyof F as F[K] extends { visitor: "hidden" } ? never : K
    ]?: Problem<`A visitor sends ${K &
      string}, and staff can't change that, so it would wait for ever. Name a field with visitor: "hidden".`>;
  };
  /** Staff can add questions of their own in Studio. `<Form>` shows them, and each record has `answers`. */
  staffQuestions?: Q;
  /** Inherit the site's Turnstile setting, require it, or keep a no-script form with the standard spam checks. */
  turnstile?: boolean;
  /** Who gets an email about each one. It needs `email` in the definition. */
  notify?: T;
  /**
   * Send one automatic reply using this name in email.messages. Its example keys name short,
   * non-private visitor fields. Use numbers for number fields and strings for the rest.
   * Staff edit this message in Emails. Removing reply reactivates any earlier form reply.
   * Use a handler only for separate messages.
   */
  reply?: R;
  /**
   * How long a record is kept after it was made, as in "1 year" or "90 days". Pakshi then deletes
   * it for good, with its files, in the night. Use it for what you promised to forget.
   */
  retain?: Retain;
}): Collection<
  "form",
  Q extends true ? F & { readonly answers: AnswersField } : F,
  [],
  false,
  {},
  string,
  boolean,
  boolean,
  false,
  false
> & {
  readonly notifies: [T] extends [never] ? false : true;
} & ([R] extends [never] ? {} : { readonly reply: R });
export function form(options: Written) {
  return { ...options, made: "form" } as const;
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
