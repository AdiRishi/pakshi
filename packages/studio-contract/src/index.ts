import { Fields, Label, When } from "@repo/fields";
import * as Schema from "effect/Schema";

import type * as Studio from "./types.ts";

export type * from "./types.ts";

export const Icon = Schema.Literals([
  "calendar",
  "camera",
  "chart",
  "clipboard",
  "clock",
  "heart",
  "images",
  "inbox",
  "library",
  "list",
  "mail",
  "map",
  "money",
  "package",
  "people",
  "store",
  "ticket",
  "truck",
  "wrench",
]) satisfies Schema.Codec<Studio.Icon>;

const name = Schema.NonEmptyString;
const names = Schema.Array(name);
const icon = Schema.optionalKey(Icon);
const note = Schema.optionalKey(Label);
/** Part of an operation's address, such as `/api/reservations/seats.run.release`. */
const segment = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9_-]*$/iu, { expected: "letters, digits, - and _" }),
);
const Direction = Schema.Literals(["asc", "desc"]);
const shown = { label: Label, icon, address: Schema.String, badge: Schema.Boolean };
/** An action can run without asking staff anything. */
const Input = Schema.Union([Fields, Schema.Struct({})]);

const ScreenEntry = Schema.Struct({ type: Schema.Literal("screen"), ...shown });
const PageEntry = Schema.Struct({
  type: Schema.Literal("page"),
  ...shown,
  module: name,
  name: segment,
  fields: Fields,
  filters: names,
  sorts: names,
  orderBy: Schema.optionalKey(
    Schema.Record(Schema.String, Direction).check(Schema.isBetweenProperties(1, 1)),
  ),
  can: Schema.Struct({
    create: Schema.Boolean,
    update: Schema.Boolean,
    delete: Schema.Boolean,
  }),
  confirmDelete: note,
  empty: note,
  actions: Schema.Array(
    Schema.Struct({
      name: segment,
      label: Label,
      record: Schema.Boolean,
      input: Input,
      confirm: note,
      when: Schema.optionalKey(When),
    }),
  ),
}).check(
  Schema.makeFilter(
    ({ sorts, orderBy = {} }) =>
      Object.keys(orderBy).every((name) => sorts.includes(name)) ||
      `Order it by one of these: ${sorts.join(", ")}.`,
  ),
);
export const StudioEntry = Schema.Union([
  ScreenEntry,
  PageEntry,
  Schema.Struct({
    type: Schema.Literal("group"),
    name,
    label: Label,
    icon,
    entries: Schema.Array(Schema.Union([ScreenEntry, PageEntry])),
  }),
]) satisfies Schema.Codec<Studio.StudioEntry>;

export const Badges = Schema.Record(
  Schema.String,
  Schema.Int,
) satisfies Schema.Codec<Studio.Badges>;

const scalar = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]);
const bound = Schema.optionalKey(scalar);
const values = Schema.JsonObject;
const version = Schema.optionalKey(Schema.String);
const Row = Schema.StructWithRest(Schema.Struct({ id: name, version }), [values]);

export const PageQuery = Schema.Struct({
  where: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.NullOr(
        Schema.Union([
          scalar,
          Schema.Struct({
            gt: bound,
            gte: bound,
            lt: bound,
            lte: bound,
            in: Schema.optionalKey(Schema.Array(scalar)),
            contains: Schema.optionalKey(Schema.NonEmptyString),
            empty: Schema.optionalKey(Schema.Literal(true)),
          }).check(Schema.isMinProperties(1)),
        ]),
      ),
    ).check(Schema.isMaxProperties(15)),
  ),
  orderBy: Schema.optionalKey(
    Schema.Record(Schema.String, Direction).check(Schema.isMaxProperties(5)),
  ),
  cursor: Schema.optionalKey(name),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
}) satisfies Schema.Codec<Studio.PageQuery>;

export const RowPage = Schema.Struct({
  items: Schema.Array(Row),
  nextCursor: Schema.NullOr(Schema.String),
}) satisfies Schema.Codec<Studio.RowPage>;

export const TitlesQuery = Schema.Struct({
  collection: name,
  ids: Schema.optionalKey(names.check(Schema.isMaxLength(50))),
  search: Schema.optionalKey(Schema.String),
}) satisfies Schema.Codec<Studio.TitlesQuery>;
export const Titles = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    withdrawn: Schema.optionalKey(Schema.Boolean),
  }),
) satisfies Schema.Codec<readonly Studio.Title[]>;

const invalid = Schema.Struct({
  status: Schema.Literal("invalid"),
  errors: Schema.Record(Schema.String, Schema.String),
});
const stopped = Schema.Struct({ status: Schema.Literals(["missing", "conflict"]) });
const refused = Schema.Struct({ status: Schema.Literal("refused"), message: name });
const key = name.check(Schema.isMaxLength(256));

export const CreateInput = Schema.Struct({
  key,
  values,
}) satisfies Schema.Codec<Studio.CreateInput>;
export const UpdateInput = Schema.Struct({
  id: name,
  version,
  changes: values,
}) satisfies Schema.Codec<Studio.UpdateInput>;
export const SaveResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("saved"), row: Schema.optionalKey(Row) }),
  Schema.Struct({
    status: Schema.Literal("exists"),
    row: Schema.optionalKey(Row),
    changed: Schema.Boolean,
  }),
  Schema.Struct({ status: Schema.Literal("duplicate"), fields: names }),
  invalid,
  stopped,
  refused,
]) satisfies Schema.Codec<Studio.SaveResult>;

export const DeleteInput = Schema.Struct({
  id: name,
  version,
}) satisfies Schema.Codec<Studio.DeleteInput>;
export const DeleteResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("deleted") }),
  Schema.Struct({ status: Schema.Literal("referenced"), by: Schema.optionalKey(Label) }),
  stopped,
  refused,
]) satisfies Schema.Codec<Studio.DeleteResult>;

export const ActionInput = Schema.Struct({
  id: Schema.optionalKey(name),
  version,
  key,
  input: values,
}) satisfies Schema.Codec<Studio.ActionInput>;
export const ActionResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("done"), message: Schema.optionalKey(Schema.String) }),
  invalid,
  stopped,
  refused,
]) satisfies Schema.Codec<Studio.ActionResult>;

export const HealthProblem = Schema.Union([
  Schema.Struct({
    module: name,
    for: Schema.Literal("staff"),
    message: Label,
    open: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ module: name, for: Schema.Literal("operator"), message: note }),
]) satisfies Schema.Codec<Studio.HealthProblem>;
