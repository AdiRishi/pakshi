import { call, calls, contract, listing, operation, pageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const Values = Schema.Record(Schema.String, Schema.Json);
const id = { id: Schema.String };

/** What every account has, with the site's own fields in wire form. Private fields are left out. */
export const Account = Schema.StructWithRest(
  Schema.Struct({ id: Schema.String, email: Schema.String, name: Schema.NullOr(Schema.String) }),
  [Values],
);
export type Account = typeof Account.Type;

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

/** `site.accounts` asks for these in a page as well, where its own code checks who is there. */
const site = { visitor: true } as const;
const reading = { staff: { can: "people.read" } } as const;
const changing = { staff: { can: "people.edit" } } as const;

/** The people who sign in on the website. */
export const accounts = contract("accounts", {
  operations: {
    current: operation({
      says: "The account of the visitor, or `null` if nobody is signed in.",
      input: {},
      output: Schema.NullOr(Account),
      who: site,
      reads: true,
    }),
    get: operation({
      says: "One account, by its ID or its email address, or `null`.",
      input: {
        by: Schema.Union([Schema.Struct(id), Schema.Struct({ email: Schema.String })]),
      },
      output: Schema.NullOr(Account),
      who: site,
      reads: true,
    }),
    page: operation({
      says: "One page of all accounts, the newest first.",
      input: {
        where: Values,
        limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
        cursor: Schema.NullOr(Schema.String),
      },
      output: Schema.Struct({
        items: Schema.Array(Account),
        nextCursor: Schema.NullOr(Schema.String),
      }),
      who: site,
      reads: true,
    }),
    add: operation({
      says: "Makes an account for somebody. If there is one with this email, it comes back unchanged.",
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
      who: site,
      waits: true,
      thing: "account",
    }),
    update: operation({
      says: "Changes an account, also what the person can't change themselves.",
      /** A value, or `{ add: n }` for a number. */
      input: { ...id, changes: Values },
      output: Account,
      who: site,
      waits: true,
      thing: "account",
    }),

    list: operation({
      says: "The people with an account, whoever came last first.",
      /** `search` finds words in names and email addresses, and three digits or more of a phone number. */
      input: listing,
      output: Schema.Struct(pageOf(Person)),
      who: reading,
      reads: true,
    }),
    open: operation({
      says: "One person, with everything that the site keeps about them.",
      input: id,
      output: OpenedPerson,
      who: reading,
      reads: true,
    }),
    create: operation({
      says: "Makes an account for somebody who hasn't signed in yet. An email that has one is a `duplicate`.",
      input: {
        /** `email`, perhaps `name`, and the site's own fields. */
        person: Values,
        /** Tells them by email how to sign in. */
        invite: Schema.Boolean,
      },
      output: OpenedPerson,
      who: changing,
      waits: true,
      thing: "account",
    }),
    change: operation({
      says: 'Changes a person, also the fields with `visitor: "read"` or `"hidden"`.',
      input: {
        ...id,
        version: Schema.String,
        /** Only what they changed: `name` and the site's own fields. */
        values: Values,
      },
      output: OpenedPerson,
      who: changing,
      waits: true,
      thing: "account",
    }),
    invite: operation({
      says: "Sends the email from `create`, also a second time.",
      input: id,
      output: Schema.Void,
      who: changing,
      waits: true,
      thing: "account",
    }),
    delete: operation({
      says: "Deletes an account with everything that belongs to it.",
      input: id,
      output: Schema.Void,
      who: changing,
      thing: "account",
    }),
  },
});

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
