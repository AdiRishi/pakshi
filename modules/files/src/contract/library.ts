import { listing, operation, pageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** Only whoever keeps the pages knows who may see or change what is on them. */
const who = { modules: true } as const;

/** The point that stays in view when a picture is cut, from 0 to 1, from the left and the top. */
export const Focus = Schema.Struct({
  x: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  y: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
});
/** What a picture shows, by language. */
export const Alt = Schema.Record(Schema.String, Schema.String);

const shown = {
  id: Schema.String,
  url: Schema.String,
  name: Schema.String,
  type: Schema.String,
  bytes: Schema.Int,
  /** 0 for anything but a picture. */
  width: Schema.Int,
  height: Schema.Int,
};

/** A file of the website, which stays until staff delete it. */
export const Medium = Schema.Struct({
  ...shown,
  focus: Focus,
  /** Milliseconds since 1970. */
  addedAt: Schema.Int,
  /** What a page says that has no description of its own for the picture. */
  alt: Alt,
  isUsed: Schema.Boolean,
});
export type Medium = typeof Medium.Type;

/** What a file was before somebody replaced it. Its `id` is for `bring_back`. */
export const Former = Schema.Struct({
  ...shown,
  /** Until then staff can bring it back. */
  until: Schema.Int,
});

/**
 * What somebody may see, by the names of collections. A file that is only used in `others` isn't there
 * for them, and neither is one that nothing uses now and only `others` have ever had. What isn't a
 * collection, such as the emails, hides nothing.
 */
const Sight = Schema.Struct({
  theirs: Schema.Array(Schema.String),
  others: Schema.Array(Schema.String),
});
export type Sight = typeof Sight.Type;

/** What a list of the library can be narrowed to. */
export const narrowing = {
  /** `search` looks in the name and the description. */
  ...listing,
  kind: Schema.Literals(["all", "picture", "recording", "document"]),
  /** `undescribed` is a picture without a description in one of the site's languages. */
  show: Schema.Literals(["all", "unused", "undescribed"]),
  orderBy: Schema.Literals(["newest", "oldest", "largest", "smallest"]),
  /** Only what a field takes. */
  types: Schema.optionalKey(Schema.Array(Schema.String)),
  maxBytes: Schema.optionalKey(Schema.Finite),
};

/** The pictures and files of the website. Those of records, orders and forms aren't here. */
export const library = {
  list: operation({
    says: "One page of the library.",
    input: { ...narrowing, sight: Sight },
    output: Schema.Struct({
      ...pageOf(Medium),
      /** Of the whole library, with the former files that can still come back. */
      size: Schema.Struct({ files: Schema.Int, bytes: Schema.Int }),
    }),
    who,
    reads: true,
  }),
  lookup: operation({
    says: "The current library files this person can see, without earlier versions.",
    input: { ids: Schema.Array(Schema.String), sight: Sight },
    output: Schema.Array(Medium),
    who,
    reads: true,
  }),
  open: operation({
    says: "One file of the library, with what it was in the last 30 days, the latest first.",
    input: { id: Schema.String, sight: Sight },
    output: Schema.Struct({ medium: Medium, former: Schema.Array(Former) }),
    who,
    reads: true,
  }),
  change: operation({
    says: "Gives a file of the library another name, description or point that stays in view.",
    input: { id: Schema.String, name: Schema.String, alt: Alt, focus: Focus },
    output: Schema.Void,
    who,
  }),
  replace: operation({
    says: "Puts another file behind an ID, for everything that names it. The same one again changes nothing, and is refused if the description is another one by now.",
    input: {
      id: Schema.String,
      /** An upload that nothing uses yet. */
      by: Schema.String,
      /** What the new one shows. */
      alt: Alt,
    },
    output: Schema.Void,
    who,
  }),
  /** What it is now can come back in the same way. */
  bring_back: operation({
    says: "Puts back what a file was before somebody replaced it. One that is back already stays.",
    input: { id: Schema.String, former: Schema.String },
    output: Schema.Void,
    who,
  }),
  /** `in_use` if something needs one of them. Earlier versions of a page lose them. */
  delete: operation({
    says: "Deletes files of the library that nothing needs.",
    input: { ids: Schema.Array(Schema.String), sight: Sight },
    output: Schema.Void,
    who,
  }),
};
