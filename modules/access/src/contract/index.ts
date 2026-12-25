import { Account } from "@repo/accounts/contract";
import { WireDate } from "@repo/definition/schema";
import { call, calls } from "@repo/runtime/contract";
import * as Schema from "effect/Schema";

/** Each collection with an ID, several, or "all" for everything in it, now and later. */
const Opens = Schema.Record(
  Schema.String,
  Schema.Union([Schema.String, Schema.Array(Schema.String)]),
);
export type Opens = typeof Opens.Type;

const Holder = Schema.Struct({
  account: Account,
  /** One for each payment, subscription or gift, the oldest first. */
  grants: Schema.NonEmptyArray(
    Schema.Struct({
      /** An ID, or "all". */
      opens: Schema.String,
      since: WireDate,
      until: Schema.NullOr(WireDate),
    }),
  ),
});

const give = call("access.give", {
  /** Giving the same again replaces `until`. */
  input: { accountId: Schema.String, opens: Opens, until: Schema.NullOr(WireDate) },
  output: Schema.Void,
  staff: { area: "money" },
});
const end = call("access.end", {
  /** "all" ends every gift in the collection. */
  input: { accountId: Schema.String, opens: Opens },
  output: Schema.Void,
  staff: { area: "money" },
});

/** What `site.access` asks the Runtime for. */
export const AccessCalls = calls(
  call("access.has", {
    input: {
      collection: Schema.String,
      id: Schema.String,
      /** Without it, the visitor. */
      accountId: Schema.NullOr(Schema.String),
    },
    output: Schema.Boolean,
    reads: true,
  }),
  /** Everyone who may open something in a collection now, page by page. */
  call("access.holders", {
    input: { collection: Schema.String, cursor: Schema.NullOr(Schema.String) },
    output: Schema.Struct({
      items: Schema.Array(Holder),
      nextCursor: Schema.NullOr(Schema.String),
    }),
    reads: true,
  }),
  give,
  end,
);

/** What staff ask for in Studio. Their gifts are apart from those of the site's code. */
export const AccessStaffCalls = calls(
  /** What one account may open now, and why. */
  call("access.list", {
    input: { accountId: Schema.String },
    output: Schema.Array(
      Schema.Struct({
        collection: Schema.String,
        /** An ID, or "all". */
        opens: Schema.String,
        /** Only a gift can be taken back. The others end with what was paid for. */
        because: Schema.Literals(["payment", "subscription", "gift"]),
        since: Schema.Int,
        until: Schema.NullOr(Schema.Int),
      }),
    ),
    staff: { area: "records" },
  }),
  give,
  end,
);
