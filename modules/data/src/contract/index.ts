import { call, calls } from "@repo/runtime/contract";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

/** An entry or a record with its values in wire form, and what `include` added. */
const Row = Schema.Record(Schema.String, Schema.Json);
export type Row = typeof Row.Type;

const Filter = Schema.Record(Schema.String, Schema.Json);
const Values = Schema.Record(Schema.String, Schema.Json);

const reading = {
  /** Its name in the definition. */
  collection: Schema.String,
  /** Only the visitor's own. */
  mine: Schema.Boolean,
  /** `null` on a site with one language. */
  language: Schema.NullOr(Schema.String),
};
const shaping = {
  /** Names of references without their `Id`, such as "course". */
  include: Schema.Array(Schema.String),
  withPrivate: Schema.Boolean,
};
const order = Schema.Array(Schema.Tuple([Schema.String, Schema.Literals(["asc", "desc"])]));

const Change = Schema.Union([
  Schema.Struct({
    change: Schema.Literal("create"),
    collection: Schema.String,
    mine: Schema.Boolean,
    /** The site makes it, so that a batch can point at a record before it is saved. */
    id: Schema.String,
    values: Values,
  }),
  Schema.Struct({
    change: Schema.Literal("update"),
    collection: Schema.String,
    mine: Schema.Boolean,
    id: Schema.String,
    /** A value, or `{ add: n }` for a number. */
    values: Values,
    if: Schema.NullOr(Filter),
  }),
  Schema.Struct({
    change: Schema.Literal("upsert"),
    collection: Schema.String,
    mine: Schema.Boolean,
    id: Schema.String,
    /** The fields of one `unique` rule. */
    key: Values,
    values: Values,
  }),
  Schema.Struct({
    change: Schema.Literal("delete"),
    collection: Schema.String,
    mine: Schema.Boolean,
    id: Schema.String,
    if: Schema.NullOr(Filter),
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
  }),
  call("data.list", {
    input: {
      ...reading,
      ...shaping,
      where: Filter,
      orderBy: order,
      limit: Schema.Int,
      cursor: Schema.NullOr(Schema.String),
    },
    output: Schema.Struct({
      items: Schema.Array(Row),
      nextCursor: Schema.NullOr(Schema.String),
    }),
  }),
  call("data.count", { input: { ...reading, where: Filter }, output: Schema.Int }),
  call("data.left", {
    input: { collection: Schema.String, place: Values },
    output: Schema.Int,
  }),
  /** Saves all of them or none, and returns the saved records, with `null` for a deleted one. */
  call("data.write", {
    input: { changes: Schema.Array(Change) },
    output: Schema.Array(Schema.NullOr(Row)),
  }),
);

type DataCall = RpcGroup.Rpcs<typeof DataCalls>;
/** What a call brings, as in `DataInput<"data.list">`. */
export type DataInput<Name extends DataCall["_tag"]> = Rpc.Payload<Rpc.ExtractTag<DataCall, Name>>;
