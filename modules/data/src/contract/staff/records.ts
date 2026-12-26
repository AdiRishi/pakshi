import { call, pageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { acting, choosing, listing, Time, Titles, Values } from "./shared.ts";

const reading = { can: { collection: "read" } } as const;
const editing = { can: { collection: "edit" } } as const;

/** All that `records.list` finds can be chosen. */
const many = { list: "records.list", version: "version" } as const;

const record = { collection: Schema.String, id: Schema.String };

/**
 * The one that you last got for this record. If somebody has changed it since, the call is refused
 * with `condition` and nothing is saved.
 */
const version = Schema.String;
/** The same. Without it, a colleague's change doesn't matter. */
const versionSeen = Schema.optionalKey(version);

/** `deleted` has those of the last 30 days. */
const show = Schema.Literals(["all", "deleted"]);

export const SavedRecord = Schema.Struct({
  id: Schema.String,
  version,
  /** Its first text, or else its first value. It can be empty. */
  title: Schema.String,
  values: Values,
  createdAt: Time,
  updatedAt: Time,
  /** Who it belongs to, in a collection with accounts. Only "people.read" shows more than the name. */
  account: Schema.NullOr(
    Schema.Struct({
      id: Schema.String,
      name: Schema.NullOr(Schema.String),
      email: Schema.NullOr(Schema.String),
      phone: Schema.NullOr(Schema.String),
    }),
  ),
  /** The payment that created it. */
  paymentId: Schema.NullOr(Schema.String),
  deletedAt: Schema.NullOr(Time),
  /** It fits `waiting` of the collection, so somebody has to do something about it. */
  isWaiting: Schema.Boolean,
  /** The names of the actions that fit it now. */
  actions: Schema.Array(Schema.String),
});

const Sheet = Schema.Struct({
  /** Such as "Bookings 2027-02-14.csv". */
  name: Schema.String,
  /** Save it as it is, because its first character tells Excel the alphabet. */
  csv: Schema.String,
});

const question = {
  /** The question itself. */
  label: Schema.NonEmptyString,
  help: Schema.optionalKey(Schema.String),
  optional: Schema.optionalKey(Schema.Boolean),
};
/** One question that staff ask in a form, as the definition of a field. */
export const Question = Schema.Struct({
  /** `crypto.randomUUID()` for a new one. */
  id: Schema.NonEmptyString,
  field: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("text"),
      ...question,
      multiline: Schema.optionalKey(Schema.Boolean),
      format: Schema.optionalKey(Schema.Literals(["email", "url", "phone"])),
    }),
    Schema.Struct({
      kind: Schema.Literal("number"),
      ...question,
      min: Schema.optionalKey(Schema.Finite),
      max: Schema.optionalKey(Schema.Finite),
    }),
    Schema.Struct({ kind: Schema.Literal("date"), ...question }),
    /** A box to tick. It is never required. */
    Schema.Struct({ kind: Schema.Literal("boolean"), ...question }),
    Schema.Struct({
      kind: Schema.Literal("select"),
      ...question,
      options: Schema.NonEmptyArray(Schema.NonEmptyString),
      many: Schema.optionalKey(Schema.Boolean),
    }),
  ]),
});
export type Question = typeof Question.Type;

/** What the list of records and forms takes. */
export const RecordsAsked = Schema.Struct({ collection: Schema.String, show, ...listing });

export const recordCalls = [
  /** Records and forms. */
  call("records.list", {
    input: RecordsAsked.fields,
    output: Schema.Struct({ ...pageOf(SavedRecord), titles: Titles }),
    staff: reading,
    reads: true,
  }),
  /** Also a deleted one. */
  call("records.open", {
    input: record,
    output: Schema.Struct({ record: SavedRecord, titles: Titles }),
    staff: reading,
    reads: true,
  }),
  /** Only where `can.create` says so. */
  call("records.create", {
    input: {
      collection: Schema.String,
      /** `crypto.randomUUID()`. Sending the same again is refused with `duplicate`. */
      id: Schema.String,
      values: Values,
    },
    output: SavedRecord,
    staff: editing,
    thing: "entry",
  }),
  call("records.change", {
    input: {
      ...record,
      version,
      /** Only the fields that they changed. */
      values: Values,
    },
    output: SavedRecord,
    staff: editing,
    many,
    thing: "entry",
  }),
  /**
   * It is kept for 30 days, unless it goes `forever`, which also works for a deleted one. It gives no
   * money back. `in_use` names what needs it.
   */
  call("records.delete", {
    input: { ...record, version: versionSeen, forever: Schema.Boolean },
    output: Schema.Null,
    staff: editing,
    many,
    thing: "entry",
  }),
  /** It is refused if its place has been taken in the meantime. */
  call("records.bring_back", {
    input: { ...record, version: versionSeen },
    output: SavedRecord,
    staff: editing,
    many,
    thing: "entry",
  }),
  /**
   * A file for Excel with every record that the list has, up to 10,000. More are refused with
   * `too_many`.
   */
  call("records.export", {
    input: {
      collection: Schema.String,
      show,
      search: listing.search,
      where: listing.where,
      orderBy: listing.orderBy,
    },
    output: Sheet,
    staff: reading,
    reads: true,
    log: "download",
    thing: "collection",
  }),
  call("records.choices", { ...choosing, staff: reading, reads: true }),
  call("records.run_action", {
    ...acting,
    input: { ...acting.input, version: versionSeen },
    staff: reading,
    many,
    thing: "entry",
  }),

  /** What staff ask in a form, below the questions that the site has. */
  call("records.questions", {
    input: { collection: Schema.String },
    output: Schema.Struct({
      questions: Schema.Array(Question),
      /** `null` if nobody has asked anything yet. */
      revision: Schema.NullOr(Schema.String),
    }),
    staff: reading,
    reads: true,
  }),
  /**
   * Replaces all of them, in this order. Visitors see it at once. An answer keeps the question as it
   * was asked, so nothing is lost when one is changed or left out. `condition` as elsewhere.
   */
  call("records.save_questions", {
    input: {
      collection: Schema.String,
      questions: Schema.Array(Question),
      revision: Schema.NullOr(Schema.String),
    },
    output: Schema.Struct({ revision: Schema.String }),
    staff: editing,
    thing: "collection",
  }),

  /** The site works the rows out each time. Each report says who may see it. */
  call("reports.run", {
    input: { name: Schema.String },
    output: Schema.Struct({
      /** At most 1,000, with values by the names in `columns` of the report. */
      rows: Schema.Array(Values),
      /** The site had more. */
      isCut: Schema.Boolean,
      titles: Titles,
    }),
    staff: { can: "any staff" },
    reads: true,
  }),
  /** All of them as a file for Excel. The site works them out for it again. */
  call("reports.export", {
    input: { name: Schema.String },
    output: Sheet,
    staff: { can: "any staff" },
    reads: true,
    log: "download",
    thing: "report",
  }),
] as const;
