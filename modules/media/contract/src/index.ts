import { Label } from "@repo/fields";
import * as Schema from "effect/Schema";

import type * as Media from "./types.ts";

export type * from "./types.ts";
export type MediaSize = Media.MediaSize;
export type MediaVariant = Media.MediaVariant;
export type MediaQuery = Media.MediaQuery;
export type MediaView = Media.MediaView;
export type MediaAsset = Media.MediaAsset;
export type MediaPage = Media.MediaPage;
export type MediaUpdate = Media.MediaUpdate;
export type MediaUpdated = Media.MediaUpdated;
export type MediaDelete = Media.MediaDelete;
export type MediaDeleted = Media.MediaDeleted;
export type MediaUpload = Media.MediaUpload;
export type MediaStarted = Media.MediaStarted;
export type MediaFinish = Media.MediaFinish;
export type MediaUploaded = Media.MediaUploaded;

export const MediaId = Schema.String.check(Schema.isUUID(4));
export const MediaIds = Schema.Array(MediaId).check(Schema.isMaxLength(80));
export const MediaSize = Schema.Literals(["small", "large"]) satisfies Schema.Codec<MediaSize>;

const dimension = Schema.Int.check(Schema.isGreaterThan(0));
export const MediaVariant = Schema.Struct({
  size: MediaSize,
  width: dimension,
  height: dimension,
  type: Schema.Literal("image/webp"),
}) satisfies Schema.Codec<MediaVariant>;

export const MediaFilename = Schema.NonEmptyString.check(
  Schema.isMaxLength(255),
  Schema.isTrimmed(),
  Schema.makeFilter((name) => name !== "." && name !== ".." && !/[/\\\p{Cc}]/u.test(name)),
);
const segment = Schema.is(MediaFilename);
const accepted = Schema.String.check(Schema.isPattern(/^(?:\*|[a-z0-9]+)\/(?:\*|[a-z0-9.+-]+)$/u));
const folder = Schema.String.check(
  Schema.isMaxLength(255),
  Schema.makeFilter((path) => path === "" || path.split("/").every(segment)),
);
const alt = Schema.String.check(Schema.isMaxLength(2000));
export const MediaQuery = Schema.Struct({
  q: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(255))),
  archived: Schema.optionalKey(Schema.Boolean),
  folder: Schema.optionalKey(folder),
  accept: Schema.optionalKey(
    Schema.Array(accepted).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  ),
  private: Schema.optionalKey(Schema.Boolean),
  cursor: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(1024))),
}) satisfies Schema.Codec<MediaQuery>;

const view = {
  id: MediaId,
  name: Schema.String,
  type: Schema.String,
  bytes: Schema.Int,
  width: Schema.optionalKey(dimension),
  height: Schema.optionalKey(dimension),
  alt,
  variants: Schema.Array(MediaVariant),
};
export const MediaView = Schema.Struct(view) satisfies Schema.Codec<Media.MediaView>;

export const MediaAsset = Schema.Struct({
  ...view,
  private: Schema.Boolean,
  folder: Schema.String,
  createdAt: Schema.Int,
  archived: Schema.Boolean,
  version: Schema.String,
}) satisfies Schema.Codec<MediaAsset>;

export const MediaPage = Schema.Struct({
  items: Schema.Array(MediaAsset),
  nextCursor: Schema.NullOr(Schema.String),
  folders: Schema.Array(Schema.String),
}) satisfies Schema.Codec<MediaPage>;

export const MediaUpdate = Schema.Struct({
  id: MediaId,
  version: MediaId,
  folder,
  alt,
  archived: Schema.Boolean,
}) satisfies Schema.Codec<MediaUpdate>;

export const MediaUpdated = Schema.Union([
  Schema.Struct({ status: Schema.Literal("saved"), file: MediaAsset }),
  Schema.Struct({ status: Schema.Literal("conflict") }),
]) satisfies Schema.Codec<MediaUpdated>;

export const MediaDelete = Schema.Struct({
  id: MediaId,
  version: MediaId,
}) satisfies Schema.Codec<MediaDelete>;

export const MediaDeleted = Schema.Union([
  Schema.Struct({ status: Schema.Literals(["deleted", "missing", "conflict"]) }),
  Schema.Struct({
    status: Schema.Literal("used"),
    by: Schema.Array(Schema.Struct({ label: Label, title: Schema.String, open: Schema.String })),
  }),
]) satisfies Schema.Codec<MediaDeleted>;

const Refused = Schema.Struct({
  status: Schema.Literal("refused"),
  reason: Schema.Literals(["type", "heic", "size", "pixels", "unreadable", "quota"]),
});

export const MediaUpload = Schema.Struct({
  name: Schema.String,
  type: Schema.String.check(Schema.isMaxLength(255)),
  bytes: Schema.Int.check(Schema.isGreaterThan(0)),
  folder,
  alt,
  private: Schema.Boolean,
}) satisfies Schema.Codec<MediaUpload>;

export const MediaStarted = Schema.Union([
  Schema.Struct({ status: Schema.Literal("started"), id: MediaId, partBytes: Schema.Int }),
  Refused,
]) satisfies Schema.Codec<MediaStarted>;

export const MediaFinish = Schema.Struct({
  id: MediaId,
  parts: Schema.Array(Schema.NonEmptyString).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(10_000),
  ),
}) satisfies Schema.Codec<MediaFinish>;

export const MediaUploaded = Schema.Union([
  Schema.Struct({ status: Schema.Literal("saved"), file: MediaAsset }),
  Refused,
]) satisfies Schema.Codec<MediaUploaded>;
