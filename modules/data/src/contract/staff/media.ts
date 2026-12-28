import { Alt, files, Focus, Former, Medium, narrowing } from "@repo/files/contract";
import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** Whoever may read or change any content. The calls look for that by themselves. */
const staff = { can: "any staff" } as const;

const id = Schema.String;

/**
 * The pictures and files of the website, which stay until staff delete them. Those of records,
 * orders, forms and private fields aren't here. One that is only on pages which somebody may not read
 * isn't there for them either.
 */
export const media = contract("media", {
  operations: {
    list: operation({
      says: "The pictures and files of the website that this person may see.",
      input: narrowing,
      output: files.operations.list.output,
      who: { staff },
      reads: true,
    }),
    open: operation({
      says: "A file of the library, with the pages that use it and what it was before.",
      input: { id },
      output: Schema.Struct({
        medium: Medium,
        /** What it was before somebody replaced it, the latest first. */
        former: Schema.Array(Former),
        /** What visitors see comes first, and in each state what somebody changed last. */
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
      who: { staff },
      reads: true,
    }),
    add: operation({
      says: "Puts files into the library that somebody has just uploaded with `files.*`.",
      input: { ids: Schema.Array(id).check(Schema.isMaxLength(100)) },
      output: Schema.Null,
      who: { staff },
      thing: "medium",
    }),
    /**
     * All of it counts at once on every page. So whoever may publish does it if the website shows
     * the file, plans to, or somebody has asked for a review of a page with it. The same is true
     * for `media.replace` and `media.bring_back`.
     */
    change: operation({
      says: "Changes the name, the description or the focus of a file.",
      input: { id, name: Schema.NonEmptyString, alt: Alt, focus: Focus },
      output: Schema.Null,
      who: { staff },
      thing: "medium",
    }),
    /**
     * It has to fit all of those places, and the refusal names the first that it doesn't fit. When the
     * answer got lost, the same call can be sent again. It changes nothing then, and gives `condition`
     * if the description is another one by now.
     */
    replace: operation({
      says: "Puts a file that somebody has just uploaded in the place of this one, wherever the website uses it.",
      input: { id, by: id, /** What the new one shows. */ alt: Alt },
      output: Schema.Null,
      who: { staff },
      thing: "medium",
    }),
    bring_back: operation({
      says: "Puts a former file back in its place, wherever the website uses it.",
      input: { id, former: Schema.String },
      output: Schema.Null,
      who: { staff },
      thing: "medium",
    }),
    /** `in_use` if a page needs one of them, also a draft or a deleted one that can come back. */
    delete: operation({
      says: "Deletes files from the library.",
      input: { ids: Schema.Array(id).check(Schema.isMinLength(1), Schema.isMaxLength(100)) },
      output: Schema.Null,
      who: { staff },
      thing: "medium",
    }),
  },
});
