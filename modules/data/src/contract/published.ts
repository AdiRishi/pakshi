import { PermissionSchema } from "@repo/definition/schema";
import { contract, hook, operation, siteListing, sitePageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { By, Row } from "./row.ts";

const EntryName = Schema.Struct({ collection: Schema.String, id: Schema.String });
export type EntryName = typeof EntryName.Type;

const reads = { who: { modules: true }, reads: true } as const;
const collection = Schema.String;
const ids = Schema.Array(Schema.String);
/** `null` on a site with one language. */
const language = Schema.NullOr(Schema.String);

/** A paragraph, or a line of subtitles with the second when it is said. */
const Line = Schema.Struct({ at: Schema.NullOr(Schema.Finite), text: Schema.String });
export type Line = typeof Line.Type;
/** `null` for what is empty, and for what the live release has no field for. */
export const ItemValues = Schema.Record(
  Schema.String,
  Schema.NullOr(Schema.Union([Schema.String, Schema.Finite])),
);
const FieldText = Schema.Struct({ field: Schema.String, lines: Schema.Array(Line) });
export type FieldText = typeof FieldText.Type;

/**
 * What visitors can read now, for a module that finds it in another way or keeps something of its
 * own about it.
 */
export const published = contract("published", {
  operations: {
    find: operation({
      says: "One entry as `data.get` finds it, also a draft that this browser previews.",
      input: { collection, by: By, language },
      output: Schema.NullOr(Row),
      ...reads,
    }),
    list: operation({
      says: "A page of entries as `data.list` answers, the newest first.",
      input: { collection, language, ...siteListing },
      output: Schema.Struct(sitePageOf(Row)),
      ...reads,
    }),
    read: operation({
      says: "The entries as a list shows them, by their ID. One that isn't published is left out.",
      input: { collection, ids, language, currency: Schema.optional(Schema.String) },
      output: Schema.Record(Schema.String, Row),
      ...reads,
    }),
    texts: operation({
      says: "What the entries say in these fields. There is one for each language that they are published in.",
      input: {
        collection,
        ids,
        fields: Schema.Array(Schema.String),
        languages: Schema.Array(Schema.String),
      },
      output: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          language: Schema.String,
          fields: Schema.Array(FieldText),
        }),
      ),
      ...reads,
    }),
    items: operation({
      says: "The items in a list of these entries, in any language. An entry that isn't published is left out.",
      input: {
        collection,
        /** The name of a field with `list`. */
        list: Schema.String,
        ids,
        /** Texts and numbers of an item that aren't translated, which come as `values`. */
        fields: Schema.optionalKey(Schema.Array(Schema.String)),
      },
      output: Schema.Array(
        Schema.Struct({ entry: Schema.String, item: Schema.String, values: ItemValues }),
      ),
      ...reads,
    }),
    ids: operation({
      says: "The IDs of all entries of a collection that are published in some language.",
      input: {
        collection,
        matching: Schema.optionalKey(
          Schema.Struct({ language: Schema.String, where: Schema.JsonObject }),
        ),
      },
      output: ids,
      ...reads,
    }),
  },
  hooks: {
    changed: hook({
      says: "Visitors read these entries in another way from now on, or no longer. They were published, taken off the site or deleted, or a file in them was replaced.",
      input: { entries: Schema.Array(EntryName) },
      output: Schema.Void,
    }),
    fitting: hook({
      says: 'Which entries or drafts of this collection fit a filter of yours, such as products that are sold out? Its name begins with that of your module, as in "shop.stock". Answer `null` if you have no such filter.',
      input: { collection, filter: Schema.String, wanted: Schema.Json },
      output: Schema.NullOr(
        Schema.Struct({
          ids,
          /** What staff need to use it. A list that they share with it needs that too. */
          needs: PermissionSchema,
        }),
      ),
      reads: true,
    }),
  },
});
