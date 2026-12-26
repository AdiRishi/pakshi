import { Person } from "@repo/accounts/contract";
import { WireDate } from "@repo/definition/schema";
import { contract, hook, listing, operation, pageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** Each collection with an ID, several, or "all" for everything in it, now and later. */
export const Opens = Schema.Record(
  Schema.String,
  Schema.Union([Schema.String, Schema.Array(Schema.String)]),
);
export type Opens = typeof Opens.Type;
/** The same as it is stored, always with a list. */
export const OpensItems = Schema.Record(Schema.String, Schema.Array(Schema.String));

const Holder = Schema.Struct({
  account: Person,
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

/** A record that accounts point at, such as a family. Each of them may open what it holds. */
const Holding = Schema.Struct({ collection: Schema.String, id: Schema.String });

/** Why somebody may open something. */
export const Grant = Schema.Struct({
  collection: Schema.String,
  /** An ID, or "all". */
  opens: Schema.String,
  /** Only a gift can be taken back. The others end with what was paid for. */
  because: Schema.Literals(["payment", "subscription", "gift"]),
  since: Schema.Int,
  until: Schema.NullOr(Schema.Int),
  /** The record that holds it, if the person has it only because they belong there. */
  through: Schema.NullOr(Holding),
});

/** Everybody whom `accounts.list` finds can be chosen. */
const many = { list: "accounts.list", takes: "accountId", version: "version" } as const;
const whom = {
  accountId: Schema.String,
  /** The person's own. If somebody has changed them since, that is refused with `condition`. */
  version: Schema.optionalKey(Schema.String),
};

export const access = contract("access", {
  operations: {
    has: operation({
      says: "Whether somebody may open one entry, or everything in a collection.",
      input: {
        collection: Schema.String,
        /** An ID, or "all". */
        id: Schema.String,
        /** Whom the business asks about. A visitor asks about themselves. */
        accountId: Schema.optionalKey(Schema.String),
        /** The same for a record that accounts point at, such as a family. */
        to: Schema.optionalKey(Holding),
      },
      output: Schema.Boolean,
      who: { visitor: true },
      reads: true,
    }),
    opened: operation({
      says: "Which of these entries an account may open.",
      input: {
        accountId: Schema.String,
        collection: Schema.String,
        ids: Schema.Array(Schema.String),
      },
      output: Schema.Array(Schema.String),
      who: { modules: true },
      reads: true,
    }),
    holders: operation({
      says: "Everyone who may open something in a collection now, with the reasons, page by page.",
      input: {
        collection: Schema.String,
        limit: listing.limit,
        cursor: listing.cursor,
        total: listing.total,
      },
      output: Schema.Struct(pageOf(Holder)),
      reads: true,
    }),
    list: operation({
      says: "What one account may open now, and why.",
      input: { accountId: Schema.String },
      output: Schema.Array(Grant),
      who: { staff: { can: "people.read" } },
      reads: true,
    }),
    give: operation({
      says: "Gives access without a payment. Giving the same again replaces when it ends.",
      input: { ...whom, opens: Opens, until: Schema.NullOr(WireDate) },
      output: Schema.Void,
      who: { staff: { can: "people.edit" }, business: true },
      many,
      thing: "access",
    }),
    share: operation({
      says: "Gives access to a record, such as a family. Whoever has an account that points at it may open the same, for as long as it does.",
      input: { ...Holding.fields, opens: Opens, until: Schema.NullOr(WireDate) },
      output: Schema.Void,
      thing: "entry",
    }),
    unshare: operation({
      says: "Ends what `share` gave. Nothing else does, also no refund of what somebody paid for it.",
      input: { ...Holding.fields, opens: Opens },
      output: Schema.Void,
      thing: "entry",
    }),
    forget: operation({
      says: "Records are gone for good. Forgets what they held.",
      input: { collection: Schema.String, ids: Schema.Array(Schema.String) },
      output: Schema.Void,
      who: { modules: true },
    }),
    end: operation({
      says: "Ends what was given. What somebody paid for stays open until that is refunded or over. Staff hear it if there was nothing to end.",
      input: { ...whom, opens: Opens },
      output: Schema.Void,
      who: { staff: { can: "people.edit" }, business: true },
      many,
      thing: "access",
    }),
  },
  hooks: {
    shares: hook({
      says: "Something is given to a record. Refuse it if there is no such record.",
      input: Holding.fields,
      output: Schema.Void,
    }),
  },
});
