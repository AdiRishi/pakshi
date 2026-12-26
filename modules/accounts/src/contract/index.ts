import { call, calls, listing, pageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const Values = Schema.Record(Schema.String, Schema.Json);

/** What every account has, with the site's own fields in wire form. Private fields are left out. */
export const Account = Schema.StructWithRest(
  Schema.Struct({ id: Schema.String, email: Schema.String, name: Schema.NullOr(Schema.String) }),
  [Values],
);
export type Account = typeof Account.Type;

/** What `site.accounts` asks the Runtime for. */
export const AccountsCalls = calls(
  /** The visitor's own, or `null` if nobody is signed in. */
  call("accounts.current", { input: {}, output: Schema.NullOr(Account), reads: true }),
  call("accounts.get", {
    input: {
      by: Schema.Union([
        Schema.Struct({ id: Schema.String }),
        Schema.Struct({ email: Schema.String }),
      ]),
    },
    output: Schema.NullOr(Account),
    reads: true,
  }),
  /** One page of all accounts, the newest first. */
  call("accounts.page", {
    input: {
      where: Values,
      limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
      cursor: Schema.NullOr(Schema.String),
    },
    output: Schema.Struct({
      items: Schema.Array(Account),
      nextCursor: Schema.NullOr(Schema.String),
    }),
    reads: true,
  }),
  /** If there is an account with this email, it comes back unchanged. */
  call("accounts.add", {
    input: {
      /** `email`, perhaps `name`, and the site's own fields. */
      person: Values,
      /** Tells them by email how to sign in, unless they had an account. `null` doesn't. */
      invite: Schema.NullOr(
        Schema.Struct({
          /** Who invites. Without it, the site does. */
          from: Schema.optionalKey(Schema.String),
          /** In place of what every invitation says there. */
          subject: Schema.optionalKey(Schema.String),
          text: Schema.optionalKey(Schema.String),
        }),
      ),
    },
    output: Account,
    thing: "account",
  }),
  call("accounts.update", {
    /** A value, or `{ add: n }` for a number. */
    input: { id: Schema.String, changes: Values },
    output: Account,
    thing: "account",
  }),
);

/** What `site.rateLimit` asks. This module answers it, because it knows who is visiting. */
export const LimitCalls = calls(
  /** Refuses with `too_many`. */
  call("limits.take", {
    input: {
      /** Chosen by the site. Each name has a count of its own. */
      name: Schema.String,
      times: Schema.Int.check(Schema.isGreaterThan(0)),
      per: Schema.Literals(["minute", "hour", "day"]),
      /** Who does it. `null` is the visitor. */
      for: Schema.NullOr(Schema.String),
    },
    output: Schema.Void,
    // A page that counts its visitors must still open in a preview.
    inPreview: true,
    log: "never",
  }),
);

const Person = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.NullOr(Schema.String),
  /** From the first of the site's own fields with `format: "phone"` that they filled in. */
  phone: Schema.NullOr(Schema.String),
  /** Milliseconds since 1970. */
  createdAt: Schema.Int,
});
const OpenedPerson = Schema.Struct({
  ...Person.fields,
  /** Goes back with a change. If the account has changed since, that is refused with `condition`. */
  version: Schema.String,
  /** The site's own fields, also the private ones. */
  values: Values,
});
const reading = { can: "people.read" } as const;
const changing = { can: "people.edit" } as const;

/** What staff ask for in Studio. */
export const AccountsStaffCalls = calls(
  /** The people with an account, whoever came last first. */
  call("accounts.list", {
    /** `search` finds words in names and email addresses, and three digits or more of a phone number. */
    input: listing,
    output: Schema.Struct(pageOf(Person)),
    staff: reading,
    reads: true,
  }),
  call("accounts.open", {
    input: { id: Schema.String },
    output: OpenedPerson,
    staff: reading,
    reads: true,
  }),
  /** For somebody who hasn't signed in yet. An email that has an account is a `duplicate`. */
  call("accounts.create", {
    input: {
      /** `email`, perhaps `name`, and the site's own fields. */
      person: Values,
      /** Tells them by email how to sign in. */
      invite: Schema.Boolean,
    },
    output: OpenedPerson,
    staff: changing,
    thing: "account",
  }),
  /** Also what the person can't change, which are the fields with `visitor: "read"` or `"hidden"`. */
  call("accounts.change", {
    input: {
      id: Schema.String,
      version: Schema.String,
      /** Only what they changed: `name` and the site's own fields. */
      values: Values,
    },
    output: OpenedPerson,
    staff: changing,
    thing: "account",
  }),
  /** Sends the email from `accounts.create`, also a second time. */
  call("accounts.invite", {
    input: { id: Schema.String },
    output: Schema.Void,
    staff: changing,
    thing: "account",
  }),
  /** Deletes an account with everything that belongs to it. */
  call("accounts.delete", {
    input: { id: Schema.String },
    output: Schema.Void,
    staff: changing,
    thing: "account",
  }),
);
