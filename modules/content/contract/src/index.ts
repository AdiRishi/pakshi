import { FieldGroups, Fields, label } from "@repo/fields";
import * as Schema from "effect/Schema";

import type * as Content from "./types.ts";

export type * from "./types.ts";

export type ContentOptions = Content.ContentOptions;
export type Entry = Content.Entry;
export type Page = Content.Page;
export type Draft = Content.Draft;
export type DraftPage = Content.DraftPage;
export type Revision = Content.Revision;
export type Change = Content.Change;
export type Write = Content.Write;
export type SiteWrite = Content.SiteWrite;
export type Decision = Content.Decision;
export type Restore = Content.Restore;
export type Schedule = Content.Schedule;
export type Deletion = Content.Deletion;
export type SiteDeletion = Content.SiteDeletion;
export type StaffConfig = Content.StaffConfig;
export type Query = Content.Query;
export type DraftQuery = Content.DraftQuery;
export type PreviewGrant = Content.PreviewGrant;

const flag = Schema.optionalKey(Schema.Boolean);
const collection = Schema.Struct({
  publishing: Schema.Literal(true),
  label,
  fields: Fields,
  indexes: Schema.optionalKey(FieldGroups),
});

export const ContentOptions = Schema.Struct({
  locales: Schema.Array(Schema.NonEmptyString).check(
    Schema.isBetweenLength(1, 12),
    Schema.isUnique(),
  ),
  defaultLocale: Schema.NonEmptyString,
  collections: Schema.Record(Schema.String, collection).check(Schema.isMinProperties(1)),
}) satisfies Schema.Codec<ContentOptions>;

export const StaffConfig = Schema.Struct({
  ...ContentOptions.fields,
  collections: Schema.Record(
    Schema.String,
    Schema.Struct({ ...collection.fields, fieldsVersion: Schema.String }),
  ),
}) satisfies Schema.Codec<StaffConfig>;

const values = Schema.JsonObject;
const id = Schema.NonEmptyString.check(Schema.isMaxLength(256));
const locale = Schema.NonEmptyString;
const version = Schema.NonEmptyString;
const cursor = Schema.optionalKey(Schema.NonEmptyString);
const limit = Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })));

export const Decision = Schema.Struct({ id, locale, version }) satisfies Schema.Codec<Decision>;
export const Schedule = Schema.Struct({
  ...Decision.fields,
  // The end of the year 9999. Later times do not sort as text.
  at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 253_402_300_799_999 })),
}) satisfies Schema.Codec<Schedule>;
export const Restore = Schema.Struct({
  ...Decision.fields,
  revision: Schema.NonEmptyString,
}) satisfies Schema.Codec<Restore>;
export const Write = Schema.Struct({
  id: Schema.optionalKey(id),
  locale,
  version: Schema.optionalKey(version),
  data: values,
}).check(
  Schema.makeFilter((input) => (input.id === undefined) === (input.version === undefined)),
) satisfies Schema.Codec<Write>;
export const SiteWrite = Schema.Struct({
  locale,
  values,
  target: Schema.optionalKey(Schema.Struct({ id, version })),
  key: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(512))),
}) satisfies Schema.Codec<SiteWrite>;

export const DraftQuery = Schema.Struct({
  locale,
  q: Schema.optionalKey(Schema.String),
  limit,
  cursor,
}) satisfies Schema.Codec<DraftQuery>;

const bound = Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite]));
const condition = Schema.Union([
  Schema.String,
  Schema.Finite,
  Schema.Boolean,
  Schema.Struct({ gte: bound, lte: bound }).check(Schema.isMinProperties(1)),
]);

/** What a lookup by ID accepts. */
export const Lookup = Schema.Struct({
  locale: Schema.optionalKey(locale),
  fallback: flag,
  include: Schema.optionalKey(Schema.Record(Schema.String, Schema.Boolean)),
}) satisfies Schema.Codec<Pick<Query, "locale" | "fallback" | "include">>;

export const Query = Schema.Struct({
  ...Lookup.fields,
  where: Schema.optionalKey(
    Schema.Record(Schema.String, condition).check(Schema.isMaxProperties(15)),
  ),
  orderBy: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Literals(["asc", "desc"])).check(Schema.isMaxProperties(5)),
  ),
  limit,
  cursor,
}) satisfies Schema.Codec<Query>;

const previewImages = Schema.Record(
  Schema.String,
  Schema.Struct({ src: Schema.String, alt: Schema.String }),
);
export const Entry = Schema.Struct({
  previewImages: Schema.optionalKey(previewImages),
  collection: Schema.String,
  id: Schema.String,
  locale: Schema.String,
  revision: Schema.String,
  data: values,
}) satisfies Schema.Codec<Entry>;

export const Page = Schema.Struct({
  items: Schema.Array(Entry),
  nextCursor: Schema.NullOr(Schema.String),
}) satisfies Schema.Codec<Page>;

export const Draft = Schema.Struct({
  ...Decision.fields,
  collection: Schema.String,
  data: values,
  live: Schema.NullOr(Entry),
  updatedAt: Schema.Int,
  scheduledAt: Schema.NullOr(Schema.Int),
}) satisfies Schema.Codec<Draft>;

export const DraftPage = Schema.Struct({
  items: Schema.Array(Draft),
  nextCursor: Schema.NullOr(Schema.String),
}) satisfies Schema.Codec<DraftPage>;

export const Revision = Schema.Struct({
  id: Schema.String,
  locale: Schema.String,
  data: values,
  createdAt: Schema.Int,
  action: Schema.Literals(["save", "publish", "withdraw", "restore", "schedule", "cancel"]),
  actor: Schema.String,
  problems: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
}) satisfies Schema.Codec<Revision>;

export const Change = Schema.Union([
  Schema.Struct({ status: Schema.Literals(["saved", "exists"]), draft: Draft }),
  Schema.Struct({
    status: Schema.Literal("invalid"),
    errors: Schema.Record(Schema.String, Schema.String),
  }),
  Schema.Struct({ status: Schema.Literals(["conflict", "missing"]) }),
]) satisfies Schema.Codec<Change>;

export const Deletion = Schema.Union([
  Schema.Struct({ status: Schema.Literals(["deleted", "conflict", "missing"]) }),
  Schema.Struct({ status: Schema.Literal("live"), locales: Schema.Array(Schema.String) }),
  Schema.Struct({
    status: Schema.Literal("referenced"),
    by: Schema.Array(
      Schema.Struct({ collection: Schema.String, id: Schema.String, title: Schema.String }),
    ),
  }),
]) satisfies Schema.Codec<Deletion>;

export const SiteDeletion = Schema.Union([
  ...Deletion.members,
  Schema.Struct({ status: Schema.Literal("scheduled"), locales: Schema.Array(Schema.String) }),
]) satisfies Schema.Codec<SiteDeletion>;

export const PreviewGrant = Schema.Struct({
  token: Schema.String,
  url: Schema.String,
  expiresAt: Schema.Int,
}) satisfies Schema.Codec<PreviewGrant>;

export { checkContent } from "./config.ts";
export { PublishedEntries } from "./service.ts";
