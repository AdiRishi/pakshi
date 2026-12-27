import { FieldsSchema } from "@repo/definition/schema";
import { contract, operation, type OperationsOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { ImportedPrice } from "./goods.ts";
import { Time, Values } from "./staff/shared.ts";

/** An entry as it was on another website, or a record, which has only the first language. */
const Entry = Schema.Struct({
  /** The same whenever the same entry is imported. */
  id: Schema.String,
  /**
   * The email address of whom a record belongs to, in a collection with accounts. `null` says that it is
   * nobody's. Without it, the file doesn't say whose it is, and a record that is there stays theirs.
   */
  account: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** Of a product of the shop: what its variants cost, which isn't a part of it. */
  prices: Schema.optionalKey(
    Schema.Array(Schema.Struct(Struct.omit(ImportedPrice.fields, ["product"]))),
  ),
  languages: Schema.Array(
    Schema.Struct({
      language: Schema.String,
      /** As in `content.save_draft`. A person in a `field.account` is their email address. */
      values: Values,
      seo: Schema.Struct({
        title: Schema.NullOr(Schema.String),
        description: Schema.NullOr(Schema.String),
      }),
      /** Where it was on the other website, such as "/2019/05/storm.html". */
      oldPaths: Schema.Array(Schema.String),
    }),
  ),
});
export type ImportedEntry = typeof Entry.Type;

/** The same for all that one run of the command asks, which is one line of the activity log. */
const Run = Schema.String.check(Schema.isUUID());

/** One for each entry, in the same order. */
const Outcomes = Schema.Array(
  /** `null` if it is done. Otherwise it is as it was before, and this says why. */
  Schema.NullOr(
    Schema.Struct({
      message: Schema.String,
      /** Somebody has changed it since the last import, so it stays as it is. */
      isStaffs: Schema.Boolean,
    }),
  ),
);
export type Outcomes = typeof Outcomes.Type;

/**
 * What `pakshi import` asks for, on behalf of whoever can deploy the site. Neither Studio nor the
 * site's code reaches these.
 */
export const importing = contract("import", {
  operations: {
    open: operation({
      says: 'What the collection takes, and which of its entries an import has made. "accounts" has the people.',
      input: { collection: Schema.String },
      output: Schema.Struct({
        made: Schema.Literals(["content", "single", "records", "people"]),
        /** A secret of the site. The ID of an entry is made with it, so that nobody can guess one. */
        key: Schema.String,
        fields: FieldsSchema,
        currency: Schema.optionalKey(Schema.String),
        /** The IDs of products by their slugs, if the site has a shop. */
        products: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
        /** What no two records share. A row of a spreadsheet is found again by it. */
        unique: Schema.Array(Schema.Array(Schema.String)),
        /** Whether each record needs the address of its owner. `null` where nobody has one. */
        owner: Schema.NullOr(Schema.Literals(["required", "optional"])),
        /** Records that nobody reads before they are approved, which `import.publish` does. */
        moderated: Schema.Boolean,
        /** Its entries have pages, so an old address can lead to one. */
        hasPages: Schema.Boolean,
        languages: Schema.NonEmptyArray(Schema.String),
        timeZone: Schema.String,
        entries: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            /** `source` of the last `import.save`. */
            source: Schema.String,
            isPublished: Schema.Boolean,
            /** Somebody has changed, planned, published, withdrawn or deleted it since, so it is theirs. */
            isStaffs: Schema.Boolean,
          }),
        ),
      }),
    }),
    check: operation({
      says: "Says what `import.save` and `import.publish` would refuse, and changes nothing.",
      input: {
        collection: Schema.String,
        entries: Schema.Array(Entry),
        /** The files that the values name and that aren't uploaded yet. */
        files: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            type: Schema.String,
            bytes: Schema.Int,
            /** 0 for anything but a picture. */
            width: Schema.Int,
            height: Schema.Int,
          }),
        ),
        /** Without it, an entry may be unfinished, as a draft may. */
        publish: Schema.Boolean,
      },
      /** One for each entry, in the same order. */
      output: Schema.Array(
        Schema.Struct({
          problems: Schema.Array(
            Schema.Struct({
              /** `null` if no field is to blame. */
              field: Schema.NullOr(Schema.String),
              /** Such as "title is required." */
              text: Schema.String,
            }),
          ),
          /** What an import leaves as staff have it, each as a sentence. It stops nothing. */
          remarks: Schema.Array(Schema.String),
          /** The person has all of this already, or something else that stays. Nothing would change. */
          isSame: Schema.optionalKey(Schema.Boolean),
          /** What it points at and isn't there. It can still come with the same import. */
          missing: Schema.Array(Schema.Struct({ to: Schema.String, id: Schema.String })),
        }),
      ),
      waits: true,
    }),
    /** One of staff stays. A record has no draft, so it is there at once. */
    save: operation({
      says: "Makes a draft of each entry, or replaces the one from an earlier import.",
      input: {
        run: Run,
        collection: Schema.String,
        entries: Schema.Array(
          Schema.Struct({
            entry: Entry,
            /** Another text whenever something of the entry is different. */
            source: Schema.String,
          }),
        ),
      },
      output: Outcomes,
      waits: true,
    }),
    uninvited: operation({
      says: "How many people have an address and can't sign in yet, because staff invite everybody here.",
      input: {},
      output: Schema.Int,
    }),
    /** The site's handlers don't hear about it, because an old article is no news. */
    publish: operation({
      says: "Shows the entries of an import to visitors, or approves its records.",
      input: {
        run: Run,
        collection: Schema.String,
        entries: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            languages: Schema.Array(Schema.String),
            /** When it went online on the other website. `null` for now. */
            publishedAt: Schema.NullOr(Time),
          }),
        ),
      },
      output: Outcomes,
      waits: true,
    }),
  },
});

export type ImportCall = OperationsOf<typeof importing>;
type Named<Name> = Extract<ImportCall, { readonly _tag: Name }>;
/** What one of them brings, as in `ImportInput<"import.save">`. */
export type ImportInput<Name extends ImportCall["_tag"]> = Named<Name>["payloadSchema"]["Type"];
/** What it answers. */
export type ImportOutput<Name extends ImportCall["_tag"]> = Named<Name>["successSchema"]["Type"];
