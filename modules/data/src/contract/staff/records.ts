import { StaffMoney } from "@repo/definition/schema";
import { contract, operation, pageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { acting, choosing, listing, RecordControls, Time, Titles, Values } from "./shared.ts";

const reading = { can: { collection: "read" } } as const;
const editing = { can: { collection: "edit" } } as const;
const publishing = { can: { collection: "publish" } } as const;

/** All that `records.list` finds can be chosen. */
const many = { list: "records.list", version: "version" } as const;
/** The version is `moderation.version` here. */
const manyRead = { ...many, reads: true } as const;

const record = { collection: Schema.String, id: Schema.String };

/**
 * The one that you last got for this record. If somebody has changed it since, the call is refused
 * with `condition` and nothing is saved.
 */
const version = Schema.String;
/** Scoped records require the displayed version. Other collections can omit it. */
const versionSeen = Schema.optionalKey(version);

/** `deleted` has those of the last 30 days, and `for_review` what somebody has to approve first. */
const show = Schema.Literals(["all", "for_review", "deleted"]);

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
  /** On scoped records, use these rights in place of the collection's change and delete flags. */
  can: Schema.optionalKey(RecordControls),
  /** The actions this member can run on this version of the record. */
  actions: Schema.Array(Schema.String),
  /** Only in a collection whose records staff approve. */
  moderation: Schema.NullOr(
    Schema.Struct({
      state: Schema.Literals(["approved", "waiting", "sent_back"]),
      /** Whether everybody reads a version of it. It can be an earlier one. */
      isOnline: Schema.Boolean,
      /** Why somebody sent it back. */
      note: Schema.NullOr(Schema.String),
      /** Since when it isn't as staff approved it. */
      since: Schema.NullOr(Time),
      /**
       * Goes back with `records.approve` and `records.send_back`. It is of what waits, so it stays while
       * the site changes something else in the record. `null` if nothing waits.
       */
      version: Schema.NullOr(Schema.String),
    }),
  ),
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

export const records = contract("records", {
  operations: {
    list: operation({
      says: "The records of a collection, or the answers of a form.",
      input: RecordsAsked.fields,
      output: Schema.Struct({ ...pageOf(SavedRecord), titles: Titles }),
      who: { staff: reading },
      reads: true,
    }),
    open: operation({
      says: "One record, also a deleted one.",
      input: record,
      output: Schema.Struct({
        record: SavedRecord,
        /** What everybody reads, if that isn't the record as it is now. */
        approved: Schema.NullOr(Values),
        titles: Titles,
      }),
      who: { staff: reading },
      reads: true,
    }),
    create: operation({
      says: "Makes a record. Only where `can.create` of the collection says so.",
      input: {
        collection: Schema.String,
        /** `crypto.randomUUID()`. Sending the same again is refused with `duplicate`. */
        id: Schema.String,
        values: Values,
      },
      output: SavedRecord,
      who: { staff: editing },
      thing: "entry",
      waits: true,
    }),
    change: operation({
      says: "Changes some fields of a record.",
      input: {
        ...record,
        version,
        /** Only the fields that they changed. */
        values: Values,
      },
      output: SavedRecord,
      who: { staff: editing },
      many: { ...many, inOrder: true },
      thing: "entry",
      waits: true,
    }),
    /**
     * It is kept for 30 days, unless it goes `forever`, which also works for a deleted one. It
     * gives no money back. `in_use` names what needs it.
     */
    delete: operation({
      says: "Deletes a record.",
      input: { ...record, version: versionSeen, forever: Schema.Boolean },
      output: Schema.Null,
      who: { staff: editing },
      many,
      thing: "entry",
    }),
    bring_back: operation({
      says: "Brings a deleted record back. It is refused if its place has been taken in the meantime.",
      input: { ...record, version: versionSeen },
      output: SavedRecord,
      who: { staff: editing },
      many: { ...many, inOrder: true },
      thing: "entry",
      waits: true,
    }),
    approve: operation({
      says: "Lets everybody read a record as it is now.",
      /** `version` is `moderation.version`. */
      input: { ...record, version: versionSeen },
      output: SavedRecord,
      who: { staff: publishing },
      many: manyRead,
      thing: "entry",
    }),
    /** What everybody reads stays, and the owner reads the note on the site. */
    send_back: operation({
      says: "Says what should change before everybody can read a record.",
      input: { ...record, version: versionSeen, note: Schema.String },
      output: SavedRecord,
      who: { staff: publishing },
      many: manyRead,
      thing: "entry",
    }),
    /** More are refused with `too_many`. */
    export: operation({
      says: "A file for Excel with every record that the list has, up to 10,000.",
      input: {
        collection: Schema.String,
        show,
        search: listing.search,
        where: listing.where,
        orderBy: listing.orderBy,
      },
      output: Sheet,
      who: { staff: reading },
      reads: true,
      log: "download",
      thing: "collection",
    }),
    choices: operation({
      says: "The entries that a reference of this collection can point at, for whoever chooses one.",
      output: choosing.output,
      input: {
        ...choosing.input,
        /** Only destinations for creating a scoped record. Default a sole result only with `search: null`. */
        forCreate: Schema.optionalKey(Schema.Boolean),
      },
      who: { staff: reading },
      reads: true,
    }),
    run_action: operation({
      says: "Runs one of the site's own buttons for a record.",
      ...acting,
      input: { ...acting.input, version: versionSeen },
      who: { staff: reading },
      many,
      thing: "entry",
      waits: true,
    }),

    questions: operation({
      says: "What staff ask in a form, below the questions that the site has.",
      input: { collection: Schema.String },
      output: Schema.Struct({
        questions: Schema.Array(Question),
        /** `null` if nobody has asked anything yet. */
        revision: Schema.NullOr(Schema.String),
      }),
      who: { staff: reading },
      reads: true,
    }),
    /**
     * An answer keeps the question as it was asked, so nothing is lost when one is changed or left
     * out. `condition` as elsewhere.
     */
    save_questions: operation({
      says: "Replaces the questions of staff in a form, in this order. Visitors see them at once.",
      input: {
        collection: Schema.String,
        questions: Schema.Array(Question),
        revision: Schema.NullOr(Schema.String),
      },
      output: Schema.Struct({ revision: Schema.String }),
      who: { staff: editing },
      thing: "collection",
    }),
  },
});

export const reports = contract("reports", {
  operations: {
    /** Each report says who may see it. */
    run: operation({
      says: "Runs a report of the site. The site works the rows out each time.",
      input: { name: Schema.String },
      output: Schema.Struct({
        /** At most 1,000, with values by the names in `columns` of the report. */
        rows: Schema.Array(Values),
        /** The site had more. */
        isCut: Schema.Boolean,
        titles: Titles,
      }),
      who: { staff: { can: "any staff" } },
      reads: true,
    }),
    export: operation({
      says: "A report as a file for Excel. The site works it out for it again.",
      input: { name: Schema.String },
      output: Sheet,
      who: { staff: { can: "any staff" } },
      reads: true,
      log: "download",
      thing: "report",
    }),
  },
});

/** What a number of the site leads to: a page, a report or a filtered collection. */
export const TileTarget = Schema.NullOr(
  Schema.Union([
    Schema.Struct({ report: Schema.String }),
    Schema.Struct({ page: Schema.String }),
    Schema.Struct({
      collection: Schema.String,
      where: Schema.Record(
        Schema.String,
        Schema.Union([Schema.Boolean, Schema.String, Schema.Array(Schema.String)]),
      ),
    }),
  ]),
);

export const tiles = contract("tiles", {
  operations: {
    /** Each tile says who may see it. */
    run: operation({
      says: "One of the site's own numbers for the first page of Studio. The site works it out each time.",
      input: { name: Schema.String },
      output: Schema.Struct({
        value: Schema.Union([Schema.Finite, StaffMoney]),
        to: TileTarget,
      }),
      who: { staff: { can: "any staff" } },
      reads: true,
    }),
  },
});
