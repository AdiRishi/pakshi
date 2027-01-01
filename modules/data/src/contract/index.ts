import { FieldsSchema, SaidSchema } from "@repo/definition/schema";
import { maxAvailabilityPlaces } from "@repo/definition/wire";
import {
  contract,
  type InputOf,
  operation,
  type OperationsOf,
  Refusal,
  siteListing,
  sitePageOf,
} from "@repo/module/contract";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { By, Row } from "./row.ts";
import { Question } from "./staff/records.ts";
import { Filter, Values } from "./staff/shared.ts";

export type { Row } from "./row.ts";
export { type EntryName, published } from "./published.ts";
export { goods } from "./goods.ts";
export { type ReadyRecord, type RecordName, records } from "./records.ts";

const inLanguage = {
  /** Its name in the definition. */
  collection: Schema.String,
  /** `null` on a site with one language. */
  language: Schema.NullOr(Schema.String),
};
const reading = {
  ...inLanguage,
  /** Whether an entry that isn't published in this language may come in another one. */
  fallback: Schema.optionalKey(Schema.Boolean),
  /** Of records that staff approve, the latest versions, also those that wait. */
  latest: Schema.optionalKey(Schema.Boolean),
};
const shaping = {
  /** Names of references without their `Id`, such as "course". */
  include: Schema.Array(Schema.String),
  withPrivate: Schema.Boolean,
  /** Only these of each entry, beside its ID. Without it, all of them. */
  select: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The currency to read a price in. Without it, the first one that the site collects. */
  currency: Schema.optionalKey(Schema.String),
};
const order = Schema.Array(Schema.Tuple([Schema.String, Schema.Literals(["asc", "desc"])]));

const Change = Schema.Union([
  Schema.Struct({
    change: Schema.Literal("create"),
    collection: Schema.String,
    /** The site makes it, so that a batch can point at a record before it is saved. */
    id: Schema.String,
    values: Values,
  }),
  Schema.Struct({
    change: Schema.Literal("update"),
    collection: Schema.String,
    id: Schema.String,
    /** A value, or `{ add: n }` for a number. */
    values: Values,
    if: Schema.NullOr(Filter),
  }),
  Schema.Struct({
    change: Schema.Literal("upsert"),
    collection: Schema.String,
    id: Schema.String,
    /** The fields of one `unique` rule. */
    key: Values,
    values: Values,
  }),
  Schema.Struct({
    change: Schema.Literal("delete"),
    collection: Schema.String,
    id: Schema.String,
    if: Schema.NullOr(Filter),
    /** Keeps nothing of it, and also takes one that was deleted before. */
    forever: Schema.optionalKey(Schema.Boolean),
  }),
]);
export type Change = typeof Change.Type;

const OwnEvent = {
  /** What the site listens to, such as "seats.sold". */
  event: Schema.String,
  values: Values,
  /** Of all events of this kind with the same `once`, only the first is sent, ever. */
  once: Schema.NullOr(Schema.NonEmptyString),
};
export type OwnEvent = Schema.Struct<typeof OwnEvent>["Type"];
/** What `site.system.data.<content>.drafts` asks for. Only the business reaches what isn't online. */
const draft = {
  /** The one with this ID, or that some code made with this key. */
  by: Schema.Union([
    Schema.Struct({ id: Schema.String }),
    Schema.Struct({ key: Schema.NonEmptyString }),
  ]),
  withPrivate: Schema.Boolean,
};
export const drafts = contract("drafts", {
  operations: {
    save: operation({
      says: "Writes a draft of content in one language, for staff to publish. It says nothing about what isn't in `values`.",
      input: {
        ...inLanguage,
        ...draft,
        /** `null` for a new one. With a key, it is new or the one that the key made before. */
        by: Schema.NullOr(draft.by),
        values: Values,
      },
      output: Row,
      thing: "draft",
      waits: true,
    }),
    get: operation({
      says: "A draft as staff see it, whether it is online or not.",
      input: { ...inLanguage, ...draft },
      output: Schema.NullOr(Row),
      reads: true,
    }),
    list: operation({
      says: "A page of the drafts that fit.",
      input: {
        ...inLanguage,
        where: Filter,
        orderBy: order,
        withPrivate: Schema.Boolean,
        ...siteListing,
      },
      output: Schema.Struct(sitePageOf(Row)),
      reads: true,
    }),
    delete: operation({
      says: "Deletes a draft that isn't online. Staff can bring it back for 30 days.",
      input: { collection: Schema.String, id: Schema.String },
      output: Schema.Void,
      thing: "entry",
    }),
  },
});
/** What one of them brings, as in `DraftsInput<"save">`. */
export type DraftsInput<Name extends keyof (typeof drafts)["operations"]> = InputOf<
  typeof drafts,
  Name
>;

const capacity = {
  collection: Schema.String,
  /** Without a name all the rules count together. */
  rule: Schema.optionalKey(Schema.String),
};

/**
 * Visitors read what is published and what is theirs, and change what is theirs. Each handler sees to
 * that.
 */
const who = { visitor: true } as const;

/** What `site.data` asks the Runtime for. */
export const data = contract("data", {
  operations: {
    restore_id: operation({
      says: "Identifies the latest restore so the site can reject approvals made before it.",
      input: {},
      output: Schema.NullOr(Schema.String),
      who: { business: true },
      reads: true,
    }),
    get: operation({
      says: "One entry or record, by its ID or by something that no two share.",
      input: {
        ...reading,
        ...shaping,
        by: By,
      },
      output: Schema.NullOr(Row),
      reads: true,
      who,
    }),
    list: operation({
      says: "A page of the entries or records that fit.",
      input: {
        ...reading,
        ...shaping,
        where: Filter,
        orderBy: order,
        ...siteListing,
      },
      output: Schema.Struct(sitePageOf(Row)),
      reads: true,
      who,
    }),
    count: operation({
      says: "How many entries or records fit.",
      input: { ...reading, where: Filter },
      output: Schema.Int,
      reads: true,
      who,
    }),
    tally: operation({
      says: "How many fit and what a field adds up to, for each group that there is.",
      input: {
        ...reading,
        where: Filter,
        /** Names of fields, or a part of a day or a moment, as it is in the time zone of the site. */
        by: Schema.Array(
          Schema.Union([
            Schema.String,
            Schema.Struct({
              part: Schema.Literals(["day", "week", "month", "year"]),
              of: Schema.String,
            }),
          ]),
        ),
        /** The field to add up. */
        sum: Schema.NullOr(Schema.String),
        withPrivate: Schema.Boolean,
      },
      output: Schema.Array(
        Schema.Struct({ group: Row, count: Schema.Int, sum: Schema.NullOr(Schema.Json) }),
      ),
      reads: true,
      who,
    }),
    left: operation({
      says: "How many places are free, by the capacity of the collection.",
      input: { ...capacity, place: Values },
      output: Schema.Int,
      reads: true,
      who,
    }),
    left_many: operation({
      says: "How many places are free for each request, in order. An invalid place has its own refusal.",
      input: {
        ...capacity,
        places: Schema.Array(Values).check(
          Schema.isMinLength(1),
          Schema.isMaxLength(maxAvailabilityPlaces),
        ),
      },
      output: Schema.Array(
        Schema.Union([
          Schema.Int,
          Schema.Struct(Struct.pick(Refusal.fields, ["code", "message", "collection", "fields"])),
        ]),
      ),
      reads: true,
      who,
    }),
    write: operation({
      says: "Saves all of these changes or none, and gives the saved records, with `null` for a deleted one.",
      input: {
        changes: Schema.Array(Change),
        ifAccountsActive: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({
              id: Schema.String,
              verifiedEmail: Schema.optionalKey(Schema.String),
            }),
          ),
        ),
        /** Events that the site sends together with these changes, or not at all. */
        events: Schema.optionalKey(Schema.Array(Schema.Struct(OwnEvent))),
        /** The answer has the private fields too, such as the private link of a new record. */
        withPrivate: Schema.optionalKey(Schema.Boolean),
      },
      output: Schema.Array(Schema.NullOr(Row)),
      thing: "records",
      who,
      waits: true,
    }),
    preview: operation({
      says: "The preview that the visitor is in, or `null`. Any other cookie means nothing.",
      input: {},
      output: Schema.NullOr(
        Schema.Struct({
          /** Milliseconds since 1970. */
          endsAt: Schema.Int,
          /** Whether it shows everything that the draft has. It leaves out what isn't finished. */
          isWhole: Schema.Boolean,
        }),
      ),
      reads: true,
      who,
    }),
    find_moved: operation({
      says: "Where an address without a page leads: a path of the site, a whole address, or `null`.",
      input: {
        /** With what follows a `?`. */
        path: Schema.String,
      },
      output: Schema.NullOr(Schema.String),
      reads: true,
      who,
    }),
    read_input: operation({
      says: "Checks what a page passes to a query or an action of the site, and gives it back with the defaults and with `null` for what was left out.",
      input: {
        fields: FieldsSchema,
        values: Values,
        /** The files stay with the site. */
        files: Schema.Record(
          Schema.String,
          Schema.Struct({ size: Schema.Int, type: Schema.String }),
        ),
      },
      output: Row,
      reads: true,
      who,
    }),
    say_why: operation({
      says: "Says to the visitor why an action of the site stopped.",
      input: {
        code: Schema.String,
        says: Schema.optionalKey(SaidSchema),
        problems: Schema.Array(
          Schema.Struct({ path: Schema.String, label: Schema.String, says: SaidSchema }),
        ),
        /** The fields that are to blame together, such as those of a `unique` rule. */
        fields: Schema.Array(Schema.String),
        /** What the visitor filled in. Only beside one of these can they read something. */
        inputs: Schema.Array(Schema.String),
        /** What to tell the site, to find the line in its log. */
        id: Schema.String,
        /** As a browser writes the languages that somebody reads. */
        reads: Schema.String,
      },
      output: Schema.Struct({
        message: Schema.String,
        /** By the name of the input. */
        fields: Schema.Record(Schema.String, Schema.String),
      }),
      reads: true,
      who,
    }),
  },
});

/** The menus of the site, for its pages. */
export const menus = contract("menus", {
  operations: {
    get: operation({
      says: "A menu as visitors see it now, without what isn't online in this language.",
      input: {
        name: Schema.String,
        /** `null` on a site with one language. */
        language: Schema.NullOr(Schema.String),
      },
      output: Schema.Array(
        Schema.Struct({
          label: Schema.String,
          url: Schema.NullOr(Schema.Struct({ $path: Schema.String })),
          items: Schema.Array(
            Schema.Struct({ label: Schema.String, url: Schema.Struct({ $path: Schema.String }) }),
          ),
        }),
      ),
      reads: true,
      who,
    }),
  },
});

/** What the site's own code tells itself, and an extension the site. */
export const events = contract("events", {
  operations: {
    emit: operation({
      says: "Tells the handlers of the site about something that its own code or an extension did.",
      input: OwnEvent,
      output: Schema.Void,
      log: "never",
    }),
  },
});

/** What staff changed in a form, for its page. */
export const forms = contract("forms", {
  operations: {
    check_sender: operation({
      says: "Refuses a form of the site that a program has filled in, by what the page added to it.",
      input: {
        /** Each one is counted by itself. */
        action: Schema.String,
        turnstile: Schema.optionalKey(
          Schema.Struct({ origin: Schema.String, token: Schema.String }),
        ),
        isTrapped: Schema.Boolean,
        waited: Schema.NullOr(Schema.Finite),
        opened: Schema.NullOr(Schema.Finite),
      },
      output: Schema.Null,
      who: { visitor: true },
      // It keeps its count when it refuses, so nothing around it may take that back.
      waits: true,
      log: "never",
    }),
    questions: operation({
      says: "What staff ask in these forms, for `<Form>`.",
      input: { forms: Schema.Array(Schema.String) },
      output: Schema.Record(
        Schema.String,
        Schema.Array(Schema.Struct({ ...Question.fields, revision: Schema.String })),
      ),
      reads: true,
      who,
    }),
    thanks: operation({
      says: "What staff say to whoever has sent this form, or `null` for the words of the site.",
      input: { form: Schema.String, language: Schema.String },
      output: Schema.NullOr(Schema.String),
      reads: true,
      who,
    }),
  },
});

export type DataCall = OperationsOf<
  typeof data | typeof drafts | typeof menus | typeof events | typeof forms
>;
/** What one of them brings, as in `DataInput<"data.list">`. */
export type DataInput<Name extends DataCall["_tag"]> = Extract<
  DataCall,
  { readonly _tag: Name }
>["payloadSchema"]["Type"];
