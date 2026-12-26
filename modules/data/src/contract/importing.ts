import { FieldsSchema } from "@repo/definition/schema";
import { call, calls } from "@repo/module/contract";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { Time, Values } from "./staff/shared.ts";

/** An entry as it was on another website, or a record, which has only the first language. */
const Entry = Schema.Struct({
  /** The same whenever the same entry is imported. */
  id: Schema.String,
  languages: Schema.Array(
    Schema.Struct({
      language: Schema.String,
      /** As in `content.save_draft`. */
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

/** The same text for an address with and without a slash at its end, and however it is encoded. */
export function normalPath(path: string) {
  const { pathname, search } = new URL(path, "https://site");
  const written = `${pathname.replace(/(?<=.)\/+$/u, "")}${search}`;
  try {
    return decodeURI(written);
  } catch {
    return written;
  }
}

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
export const ImportCalls = calls(
  /** What the collection takes, and which of its entries an import has made. */
  call("import.open", {
    input: { collection: Schema.String },
    output: Schema.Struct({
      made: Schema.Literals(["content", "single", "records"]),
      fields: FieldsSchema,
      /** What no two records share. A row of a spreadsheet is found again by it. */
      unique: Schema.Array(Schema.Array(Schema.String)),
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
          /** Somebody has changed, planned, withdrawn or deleted it since, so it is theirs. */
          isStaffs: Schema.Boolean,
        }),
      ),
    }),
  }),
  /** Says what `import.save` and `import.publish` would refuse, and changes nothing. */
  call("import.check", {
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
            /** Such as "news.title is required." */
            text: Schema.String,
          }),
        ),
        /** What it points at and isn't there. It can still come with the same import. */
        missing: Schema.Array(Schema.Struct({ to: Schema.String, id: Schema.String })),
      }),
    ),
  }),
  /**
   * Makes a draft of each, or replaces the one from an earlier import. One of staff stays. A record
   * has no draft, so it is there at once.
   */
  call("import.save", {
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
  }),
  /**
   * Shows them to visitors. The site's handlers don't hear about it, because an old article is no
   * news.
   */
  call("import.publish", {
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
  }),
);

export type ImportCall = RpcGroup.Rpcs<typeof ImportCalls>;
/** What one of these calls brings, as in `ImportInput<"import.save">`. */
export type ImportInput<Name extends ImportCall["_tag"]> = Rpc.Payload<
  Rpc.ExtractTag<ImportCall, Name>
>;
/** What it answers. */
export type ImportOutput<Name extends ImportCall["_tag"]> = Rpc.Success<
  Rpc.ExtractTag<ImportCall, Name>
>;
