import { call, listing, pageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Time } from "./shared.ts";

/** Whoever may read or change any content. The calls look for that by themselves. */
const staff = { can: "any staff" } as const;

/** The point that stays in view when a picture is cut, from 0 to 1, from the left and the top. */
const Focus = Schema.Struct({
  x: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  y: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
});
/** What a picture shows, by language. */
const Alt = Schema.Record(Schema.String, Schema.String);

const Medium = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  name: Schema.String,
  type: Schema.String,
  bytes: Schema.Int,
  /** 0 for anything but a picture. */
  width: Schema.Int,
  height: Schema.Int,
  focus: Focus,
  addedAt: Time,
  /** A place that gets the picture starts with this, and can say something else. */
  alt: Alt,
  isUsed: Schema.Boolean,
});

const id = Schema.String;

/**
 * The pictures and files of the website, which stay until staff delete them. Those of records,
 * orders, forms and private fields aren't here.
 */
export const mediaCalls = [
  call("media.list", {
    input: {
      /** `search` looks in the name and the description. */
      ...listing,
      kind: Schema.Literals(["all", "picture", "recording", "document"]),
      show: Schema.Literals(["all", "unused", "undescribed"]),
      orderBy: Schema.Literals(["newest", "largest"]),
    },
    output: Schema.Struct({
      ...pageOf(Medium),
      /** Of the whole library, with the former files that can still come back. */
      size: Schema.Struct({ files: Schema.Int, bytes: Schema.Int }),
    }),
    staff,
    reads: true,
  }),
  call("media.open", {
    input: { id },
    output: Schema.Struct({
      medium: Medium,
      /** What it was before somebody replaced it. */
      former: Schema.NullOr(
        Schema.Struct({
          url: Schema.String,
          name: Schema.String,
          type: Schema.String,
          bytes: Schema.Int,
          /** Until then it can come back, and links to it still work. */
          until: Time,
        }),
      ),
      uses: Schema.Array(
        Schema.Struct({
          collection: Schema.String,
          id: Schema.String,
          title: Schema.String,
          state: Schema.Literals(["online", "planned", "draft", "deleted"]),
          /** What the picture shows there. `null` for all languages together. */
          alt: Schema.Array(
            Schema.Struct({ language: Schema.NullOr(Schema.String), text: Schema.String }),
          ),
        }),
      ),
      /** How many others this person may not see. */
      hidden: Schema.Int,
      /** Whether something beside the website holds it, such as an order. It can't change then. */
      isHeld: Schema.Boolean,
      /** Whether an earlier version of an entry has it, which loses it with the file. */
      isInVersions: Schema.Boolean,
      /** Whether this person may replace it, or bring the former one back. */
      canReplace: Schema.Boolean,
    }),
    staff,
    reads: true,
  }),
  /** Puts files into the library that somebody has just uploaded with `files.*`. */
  call("media.add", {
    input: { ids: Schema.Array(id).check(Schema.isMaxLength(100)) },
    output: Schema.Null,
    staff,
    thing: "medium",
  }),
  call("media.change", {
    input: { id, name: Schema.NonEmptyString, alt: Alt, focus: Focus },
    output: Schema.Null,
    staff,
    thing: "medium",
  }),
  /**
   * Puts a file that somebody has just uploaded in the place of this one, wherever the website uses
   * it. A picture takes the place of a picture. Whoever can publish may do it if the website shows
   * the file, plans to, or somebody has asked for a review of a page with it.
   */
  call("media.replace", {
    input: { id, by: id },
    output: Schema.Null,
    staff,
    thing: "medium",
  }),
  call("media.bring_back", { input: { id }, output: Schema.Null, staff, thing: "medium" }),
  /** `in_use` if a page needs one of them, also a draft or a deleted one that can come back. */
  call("media.delete", {
    input: { ids: Schema.Array(id).check(Schema.isMinLength(1), Schema.isMaxLength(100)) },
    output: Schema.Null,
    staff,
    thing: "medium",
  }),
] as const;
