import { contract, operation, listing, pageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Time } from "./shared.ts";

/** Whoever may read or publish any content. The calls look for that by themselves. */
const staff = { can: "any staff" } as const;

const Page = Schema.Struct({ collection: Schema.String, id: Schema.String });

/** Where a visitor ends who follows an old address. */
const LeadsTo = Schema.Union([
  Schema.Struct({
    ...Page.fields,
    language: Schema.String,
    title: Schema.String,
    /** Its address now, or `null` while it isn't online. The old one then leads nowhere. */
    path: Schema.NullOr(Schema.String),
  }),
  /** Such as "/visit" or "https://tickets.example". */
  Schema.Struct({ address: Schema.String }),
]);

/** Addresses without a page that lead to one. A page of the site always wins against them. */
export const oldAddresses = contract("old_addresses", {
  operations: {
    list: operation({
      says: "Addresses without a page that lead to one.",
      input: {
        search: listing.search,
        limit: listing.limit,
        cursor: listing.cursor,
        total: listing.total,
        /**
         * `staff` have those that somebody added, and `import` those of another website. `changed` are
         * the ones that pages had before.
         */
        show: Schema.Literals(["staff", "import", "changed"]),
      },
      output: Schema.Struct(
        pageOf(
          Schema.Struct({
            /** Such as "/2019/05/storm.html". */
            path: Schema.String,
            /** `null` if the website doesn't have that any more, in no form. */
            leadsTo: Schema.NullOr(LeadsTo),
            at: Time,
            by: Schema.NullOr(Schema.String),
            /** Only of `changed`, for `content.free_address`. */
            own: Schema.NullOr(
              Schema.Struct({
                ...Page.fields,
                field: Schema.String,
                language: Schema.NullOr(Schema.String),
                slug: Schema.String,
              }),
            ),
            /** Whether this person may change or delete it. */
            canChange: Schema.Boolean,
          }),
        ),
      ),
      who: { staff },
      reads: true,
    }),
    save: operation({
      says: "Leads an old address to a page or to another address, in place of what it led to before.",
      input: {
        /** A path, or a whole address of the old website. */
        path: Schema.String,
        /** The one that this replaces, or `null` for a new one. */
        was: Schema.NullOr(Schema.String),
        to: Schema.Union([
          Schema.Struct({ ...Page.fields, language: Schema.String }),
          Schema.Struct({ address: Schema.String }),
        ]),
      },
      output: Schema.Struct({ path: Schema.String }),
      who: { staff },
      thing: "old_address",
    }),
    delete: operation({
      says: "Deletes an old address, so that it leads nowhere.",
      input: { path: Schema.String },
      output: Schema.Null,
      who: { staff },
      thing: "old_address",
    }),
  },
});

export const pages = contract("pages", {
  operations: {
    /** Those that there is only one of come first. */
    find: operation({
      says: "Pages of the website, for somebody who leads visitors to one.",
      input: {
        /** Words in the label of the page, or in its texts in any language. */
        search: Schema.NullOr(Schema.String),
        /** Without it, 0. */
        page: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
      },
      output: Schema.Struct({
        items: Schema.Array(
          Schema.Struct({
            ...Page.fields,
            title: Schema.String,
            /** Of its collection, such as "News". */
            label: Schema.String,
          }),
        ),
        hasMore: Schema.Boolean,
      }),
      who: { staff },
      reads: true,
    }),
  },
});
