import { Alt, files, Focus, Former, Medium, narrowing } from "@repo/files/contract";
import { call } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** Whoever may read or change any content. The calls look for that by themselves. */
const staff = { can: "any staff" } as const;

const id = Schema.String;

/**
 * The pictures and files of the website, which stay until staff delete them. Those of records,
 * orders, forms and private fields aren't here. One that is only on pages which somebody may not read
 * isn't there for them either.
 */
export const mediaCalls = [
  call("media.list", {
    input: narrowing,
    output: files.operations.list.output,
    staff,
    reads: true,
  }),
  call("media.open", {
    input: { id },
    output: Schema.Struct({
      medium: Medium,
      /** What it was before somebody replaced it, the latest first. */
      former: Schema.Array(Former),
      uses: Schema.Array(
        Schema.Struct({
          collection: Schema.String,
          id: Schema.String,
          title: Schema.String,
          state: Schema.Literals(["online", "planned", "draft", "deleted"]),
          /** What the page says itself that it shows. `null` for all languages together. */
          alt: Schema.Array(
            Schema.Struct({ language: Schema.NullOr(Schema.String), text: Schema.String }),
          ),
          /** Whether a place there says what the library says. */
          follows: Schema.Boolean,
        }),
      ),
      /** How many others this person may not see. */
      hidden: Schema.Int,
      /** Whether something beside the website holds it, such as an order. It can't change then. */
      isHeld: Schema.Boolean,
      /** Whether an earlier version of an entry has it, which loses it with the file. */
      isInVersions: Schema.Boolean,
      /** Whether this person may change it, replace it, or bring a former one back. */
      canChange: Schema.Boolean,
      /** What fits all the places that have it, for one that replaces it. */
      accepts: Schema.Struct({
        image: Schema.Boolean,
        types: Schema.NullOr(Schema.Array(Schema.String)),
        maxMb: Schema.NullOr(Schema.Finite),
      }),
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
  /**
   * All of it counts at once on every page. So whoever may publish does it if the website shows the
   * file, plans to, or somebody has asked for a review of a page with it. The same is true for
   * `media.replace` and `media.bring_back`.
   */
  call("media.change", {
    input: { id, name: Schema.NonEmptyString, alt: Alt, focus: Focus },
    output: Schema.Null,
    staff,
    thing: "medium",
  }),
  /**
   * Puts a file that somebody has just uploaded in the place of this one, wherever the website uses
   * it. It has to fit all of those places, and the refusal names the first that it doesn't fit.
   */
  call("media.replace", {
    input: { id, by: id, /** What the new one shows. */ alt: Alt },
    output: Schema.Null,
    staff,
    thing: "medium",
  }),
  call("media.bring_back", {
    input: { id, former: Schema.String },
    output: Schema.Null,
    staff,
    thing: "medium",
  }),
  /** `in_use` if a page needs one of them, also a draft or a deleted one that can come back. */
  call("media.delete", {
    input: { ids: Schema.Array(id).check(Schema.isMinLength(1), Schema.isMaxLength(100)) },
    output: Schema.Null,
    staff,
    thing: "medium",
  }),
] as const;
