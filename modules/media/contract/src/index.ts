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
export type MediaUpload = Media.MediaUpload;

export const MediaId = Schema.String.check(Schema.isUUID(4));
export const MediaIds = Schema.Array(MediaId).check(Schema.isMaxLength(80));
export const MediaSize = Schema.Literals(["small", "large"]) satisfies Schema.Codec<MediaSize>;

const dimension = Schema.Int.check(Schema.isGreaterThan(0));
export const MediaVariant = Schema.Struct({
  size: MediaSize,
  width: dimension,
  height: dimension,
  type: Schema.Literals(["image/png", "image/jpeg", "image/webp"]),
}) satisfies Schema.Codec<MediaVariant>;

export const MediaFilename = Schema.NonEmptyString.check(
  Schema.isMaxLength(255),
  Schema.isTrimmed(),
  Schema.makeFilter((name) => name !== "." && name !== ".." && !/[/\\\p{Cc}]/u.test(name)),
);
const segment = Schema.is(MediaFilename);
const folder = Schema.String.check(
  Schema.isMaxLength(255),
  Schema.makeFilter((path) => path === "" || path.split("/").every(segment)),
);
const alt = Schema.String.check(Schema.isMaxLength(2000));
export const MediaQuery = Schema.Struct({
  q: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(255))),
  archived: Schema.optionalKey(Schema.Boolean),
  folder: Schema.optionalKey(folder),
  cursor: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(1024))),
}) satisfies Schema.Codec<MediaQuery>;

const view = {
  id: MediaId,
  width: dimension,
  height: dimension,
  alt,
  variants: Schema.Array(MediaVariant),
};
export const MediaView = Schema.Struct(view) satisfies Schema.Codec<Media.MediaView>;

export const MediaAsset = Schema.Struct({
  ...view,
  name: Schema.String,
  folder: Schema.String,
  createdAt: Schema.Int,
  archived: Schema.Boolean,
  bytes: Schema.Int,
  type: Schema.String,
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
  Schema.Struct({ status: Schema.Literal("saved"), image: MediaAsset }),
  Schema.Struct({ status: Schema.Literal("conflict") }),
]) satisfies Schema.Codec<MediaUpdated>;

const file = Schema.instanceOf(File);
const variant = file.check(Schema.makeFilter(({ size }) => size > 0 && size <= 2 * 1024 * 1024));
export const MediaUpload = Schema.Struct({
  original: file.check(
    Schema.makeFilter(({ size, name }) => size > 0 && size <= 8 * 1024 * 1024 && segment(name)),
  ),
  small: variant,
  large: Schema.optionalKey(variant),
  folder,
  alt,
}) satisfies Schema.Codec<MediaUpload>;
