import { FieldsSchema, SaidSchema } from "@repo/definition/schema";
import { call, calls, siteListing, sitePageOf } from "@repo/module/contract";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { Question } from "./staff/records.ts";

export { type ReadyRecord, type RecordName, records } from "./records.ts";

/** An entry or a record with its values in wire form, and what `include` added. */
const Row = Schema.Record(Schema.String, Schema.Json);
export type Row = typeof Row.Type;

const Filter = Schema.Record(Schema.String, Schema.Json);
const Values = Schema.Record(Schema.String, Schema.Json);

const reading = {
  /** Its name in the definition. */
  collection: Schema.String,
  /** `null` on a site with one language. */
  language: Schema.NullOr(Schema.String),
};
const shaping = {
  /** Names of references without their `Id`, such as "course". */
  include: Schema.Array(Schema.String),
  withPrivate: Schema.Boolean,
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

/** What `site.data` asks the Runtime for. */
export const DataCalls = calls(
  call("data.get", {
    input: {
      ...reading,
      ...shaping,
      /** Its ID, a slug, a private link's token, or the fields of a `unique` rule. */
      by: Schema.Union([Schema.Struct({ id: Schema.String }), Schema.Struct({ key: Values })]),
    },
    output: Schema.NullOr(Row),
    reads: true,
  }),
  call("data.list", {
    input: {
      ...reading,
      ...shaping,
      where: Filter,
      orderBy: order,
      ...siteListing,
    },
    output: Schema.Struct(sitePageOf(Row)),
    reads: true,
  }),
  call("data.count", {
    input: { ...reading, where: Filter },
    output: Schema.Int,
    reads: true,
  }),
  call("data.left", {
    input: {
      collection: Schema.String,
      /** The name of one rule of its capacity. Without it, all of them count together. */
      rule: Schema.optionalKey(Schema.String),
      place: Values,
    },
    output: Schema.Int,
    reads: true,
  }),
  /** Saves all of them or none, and returns the saved records, with `null` for a deleted one. */
  call("data.write", {
    input: {
      changes: Schema.Array(Change),
      /** The answer has the private fields too, such as the private link of a new record. */
      withPrivate: Schema.optionalKey(Schema.Boolean),
    },
    output: Schema.Array(Schema.NullOr(Row)),
    thing: "records",
  }),
  /** The preview that the visitor is in, or `null`. Any other cookie means nothing. */
  call("data.preview", {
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
  }),
  /** Where an address without a page leads: a path of the site, a whole address, or `null`. */
  call("data.find_moved", {
    input: {
      /** With what follows a `?`. */
      path: Schema.String,
    },
    output: Schema.NullOr(Schema.String),
    reads: true,
  }),
  /** A menu as visitors see it now, without what isn't online in this language. */
  call("menus.get", {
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
  }),
  /** Tells the site about something that one of its extensions did. */
  call("events.emit", {
    input: {
      /** What the site listens to, such as "seats.sold". */
      event: Schema.String,
      values: Values,
    },
    output: Schema.Void,
    log: "never",
  }),
  /**
   * Checks what a page passes to a query or an action of the site, and gives it back with the defaults
   * and with `null` for what was left out. Nothing is saved.
   */
  call("data.read_input", {
    input: {
      fields: FieldsSchema,
      values: Values,
      /** The files stay with the site. */
      files: Schema.Record(Schema.String, Schema.Struct({ size: Schema.Int, type: Schema.String })),
    },
    output: Row,
    reads: true,
  }),
  /** Says to the visitor why an action of the site stopped. */
  call("data.say_why", {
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
  }),
  /** What staff ask in these forms, for `<Form>`. */
  call("forms.questions", {
    input: { forms: Schema.Array(Schema.String) },
    output: Schema.Record(Schema.String, Schema.Array(Question)),
    reads: true,
  }),
  /** What staff say to whoever has sent this form, or `null` for the words of the site. */
  call("forms.thanks", {
    input: { form: Schema.String, language: Schema.String },
    output: Schema.NullOr(Schema.String),
    reads: true,
  }),
);

type DataCall = RpcGroup.Rpcs<typeof DataCalls>;
/** What a call brings, as in `DataInput<"data.list">`. */
export type DataInput<Name extends DataCall["_tag"]> = Rpc.Payload<Rpc.ExtractTag<DataCall, Name>>;
