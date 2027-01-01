import { AppUserSchema, JoinSchema, PermissionSchema, SaidSchema } from "@repo/definition/schema";
import {
  contract,
  hook,
  listing,
  operation,
  pageOf,
  siteListing,
  sitePageOf,
} from "@repo/module/contract";
import { Html } from "@repo/pages/html";
import * as Schema from "effect/Schema";

const Values = Schema.Record(Schema.String, Schema.Json);
const id = { id: Schema.String };

const about = {
  ...id,
  name: Schema.NullOr(Schema.String),
  phone: Schema.NullOr(Schema.String),
  /** The preferred language when they chose it, even if the site no longer offers it. */
  language: Schema.NullOr(Schema.String),
};
/** Whom records, payments and access belong to. Not everybody has an account, or an address. */
export const Person = Schema.StructWithRest(
  Schema.Struct({ ...about, email: Schema.NullOr(Schema.String) }),
  [Values],
);
export type Person = typeof Person.Type;

/** What staff sort people into, such as "Wholesale". */
const Group = Schema.Struct({ ...id, name: Schema.String });

const ListedPerson = Schema.Struct({
  ...about,
  userId: Schema.optionalKey(Schema.String),
  email: Schema.NullOr(Schema.String),
  /** Without one they can't sign in, such as somebody who only ordered. */
  hasAccount: Schema.Boolean,
  /** Since when they can't sign in, because staff or the site's code said so. */
  blockedAt: Schema.NullOr(Schema.Int),
  /** Milliseconds since 1970. */
  createdAt: Schema.Int,
  groups: Schema.Array(Group),
  /** The site's own fields that a list can be narrowed by. */
  values: Values,
});
const OpenedPerson = Schema.Struct({
  ...ListedPerson.fields,
  /** When they first signed in, in milliseconds since 1970. `null` if they never did. */
  joinedAt: Schema.NullOr(Schema.Int),
  /** When the last invitation went to them, in milliseconds since 1970. */
  invitedAt: Schema.NullOr(Schema.Int),
  /** Then only `change_address` gives them another address. */
  hasSignedIn: Schema.Boolean,
  /** Goes back with a change. If the account has changed since, that is refused with `condition`. */
  version: Schema.String,
  /** The site's own fields, also the private ones. */
  values: Values,
  /** Others with an address of the same mailbox. A block doesn't take these. */
  sameMailbox: Schema.Array(
    Schema.Struct({ id: Schema.String, name: Schema.NullOr(Schema.String), email: Schema.String }),
  ),
});

/** What the list for staff takes. */
export const PeopleAsked = Schema.Struct({
  /** Finds words in names and email addresses, and three digits or more of a phone number. */
  ...listing,
  /**
   * The site's own fields, `language`, `hasAccount` and `createdAt`, as in `{ hasAccount: true }`.
   * `in.group` is the ID of a group, or `{ in: [...] }` for any of several. What the hook `sets` names is `true`, as in
   * `{ "in.buyers": true }`. No field has a full stop in its name.
   */
  where: Schema.optionalKey(Values),
  /** By "name" or "createdAt". Without it, whoever came last is first. */
  orderBy: Schema.optionalKey(
    Schema.Array(Schema.Tuple([Schema.String, Schema.Literals(["asc", "desc"])])),
  ),
});

/** All that `accounts.list` finds can be chosen. */
const many = { list: "accounts.list", version: "version" } as const;
/** From `accounts.open`. If the account has changed since, that is refused with `condition`. */
const versionSeen = { version: Schema.optionalKey(Schema.String) };

/** The browser of the visitor. Only the site knows it, and these operations leave cookies in it. */
const FromBrowser = Schema.Struct({
  /** Of the site, such as `https://saanjh.example`. */
  origin: Schema.String,
  /** The languages that the visitor reads, as a browser writes them. */
  reads: Schema.String,
});
export type FromBrowser = typeof FromBrowser.Type;
/** The cookie of this name, which says how far they are. */
const signingIn = { signingIn: Schema.NullOr(Schema.String) };
/** A page of the site for afterwards. It is checked each time, because anybody can write another one. */
const returnTo = { returnTo: Schema.NullOr(Schema.String) };
/** Whole `Set-Cookie` headers for the answer to the browser. */
const cookies = { cookies: Schema.Array(Schema.String) };
const leads = Schema.Struct({
  /** The whole address of the next page. */
  to: Schema.String,
  ...cookies,
});
/** The activity log has what staff do, and nobody of them signs a visitor in or out. */
const byVisitor = { who: { visitor: true }, log: "never" } as const;

const reading = { staff: { can: "people.read" } } as const;
const changing = { staff: { can: "people.edit" } } as const;

/**
 * Whose things a module looks for. What `opens` counts and what `readdressed` moves have to be the same,
 * so use one condition for both.
 */
const owner = {
  account: Schema.String,
  /**
   * The address that they have signed in with, or `null`. What somebody bought with it, without signing
   * in, is theirs too. Any other one can be a typing mistake, and belong to anybody.
   */
  proven: Schema.NullOr(Schema.String),
};

const Copy = Schema.Struct({
  data: Values,
  files: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        ...id,
        name: Schema.String,
        type: Schema.String,
        url: Schema.String,
      }),
    ),
  ),
});

const subject = {
  account: Schema.String,
  /** Current and former addresses, except those now in use by another account. */
  addresses: Schema.Array(Schema.String),
};
export type Subject = Schema.Struct<typeof subject>["Type"];

/** The people whom the site knows, and their accounts. */
export const accounts = contract("accounts", {
  operations: {
    current: operation({
      says: "The account of the visitor without what is hidden from them, or `null` if nobody is signed in.",
      input: {},
      output: Schema.NullOr(Person),
      who: { visitor: true },
      reads: true,
    }),
    open_sign_in: operation({
      says: "What the site's own sign-in page shows to this browser.",
      input: {
        browser: FromBrowser,
        ...signingIn,
        /** The cookie of this name, with the site's words for what goes on afterwards. */
        waiting: Schema.NullOr(Schema.String),
        ...returnTo,
      },
      output: Schema.Struct({
        isSignedIn: Schema.Boolean,
        details: Schema.NullOr(Schema.String),
        /** The page of the site that they go to afterwards, as a link has it. */
        returnTo: Schema.String,
        /** Where a code went. After the first time, it is shortened, as in "a…@home.example". */
        sentTo: Schema.NullOr(Schema.String),
        /** Why not everybody gets a code at the moment. It is the same for every address. */
        notForAll: Schema.NullOr(Schema.String),
        /** Why they are back at the beginning. It is there once. */
        problem: Schema.NullOr(Schema.String),
        /** A form that somebody sent in this browser before, and the link that deletes it. */
        waits: Schema.NullOr(Schema.Struct({ says: Schema.String, deleteAt: Schema.String })),
        ways: Schema.Array(Schema.Literals(["email", "google"])),
        join: JoinSchema,
        ...cookies,
      }),
      ...byVisitor,
      reads: true,
    }),
    send_code: operation({
      says: "Emails a code for signing in. The answer is the same for an address without an account.",
      input: {
        browser: FromBrowser,
        ...signingIn,
        token: Schema.optionalKey(Schema.String),
        /** `null` for the one that got the last code from this browser. */
        email: Schema.NullOr(Schema.String),
      },
      output: Schema.Struct(cookies),
      ...byVisitor,
      waits: true,
    }),
    check_code: operation({
      says: "Signs the visitor in with the code that went to them, and says where they go on.",
      input: { browser: FromBrowser, ...signingIn, code: Schema.String, ...returnTo },
      output: leads,
      ...byVisitor,
      waits: true,
    }),
    go_to_google: operation({
      says: "Google's page where the visitor chooses an account.",
      input: { browser: FromBrowser, ...returnTo },
      output: leads,
      ...byVisitor,
      waits: true,
    }),
    sign_out: operation({
      says: "Ends the session of the visitor, or all that they have.",
      input: { everywhere: Schema.Boolean },
      output: Schema.Void,
      ...byVisitor,
    }),
    list_passkeys: operation({
      says: "The passkeys of the visitor, the oldest first.",
      input: {},
      output: Schema.Array(
        Schema.Struct({
          ...id,
          /** The address of the site where it was made, such as "www.saanjh.example". It works only there. */
          host: Schema.String,
          /** Such as "Chrome", if the browser said so. */
          browser: Schema.NullOr(Schema.String),
          /** Such as "Android". */
          system: Schema.NullOr(Schema.String),
          /** Milliseconds since 1970. */
          createdAt: Schema.Int,
        }),
      ),
      ...byVisitor,
      reads: true,
    }),
    remove_passkey: operation({
      says: "Deletes a passkey of the visitor, for example of a phone that they have lost.",
      input: id,
      output: Schema.Void,
      ...byVisitor,
    }),
    save: operation({
      says: "Changes the visitor's own account, and only what the person may change.",
      input: { changes: Values },
      output: Person,
      ...byVisitor,
      waits: true,
    }),
    get: operation({
      says: "One account, by its ID or its email address, or `null`.",
      input: {
        by: Schema.Union([
          Schema.Struct(id),
          Schema.Struct({ userId: Schema.String }),
          Schema.Struct({ email: Schema.String }),
        ]),
      },
      output: Schema.NullOr(Person),
      reads: true,
    }),
    page: operation({
      says: "One page of all accounts, the newest first.",
      input: {
        where: Values,
        ...siteListing,
      },
      output: Schema.Struct(sitePageOf(Person)),
      reads: true,
    }),
    add: operation({
      says: "Creates an account or fills in missing required details on a pending invitation. Complete accounts stay unchanged.",
      input: {
        /** `email`, perhaps `name`, `phone` and `language`, and the site's own fields. */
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
        /** For an address of a mailbox that somebody who is blocked reads too. */
        isSomebodyElse: Schema.optionalKey(Schema.Boolean),
      },
      output: Person,
      waits: true,
      thing: "account",
    }),
    update: operation({
      says: "Changes an account, also what the person can't change themselves.",
      /** A value, or `{ add: n }` for a number. */
      input: { ...id, changes: Values },
      output: Person,
      waits: true,
      thing: "account",
    }),

    list: operation({
      says: "Everybody whom the site knows, whoever came last first.",
      input: PeopleAsked.fields,
      output: Schema.Struct(pageOf(ListedPerson)),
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
    copy: operation({
      says: "Downloads one person's data across all modules, including private fields and payments.",
      input: { ...id, version: Schema.String },
      output: Copy,
      who: { staff: { can: "people.export" } },
      reads: true,
      log: "download",
      thing: "account",
    }),
    create: operation({
      says: "Adds somebody. With an email they have an account, and one that is there already is a `duplicate`.",
      input: {
        /** `email`, `name` or `phone`, perhaps `language`, and the site's own fields. */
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
        /** Only what they changed, also `email` until they have signed in with it. */
        values: Values,
      },
      output: OpenedPerson,
      who: changing,
      waits: true,
      thing: "account",
    }),
    change_address: operation({
      says: "Gives a person another email address, also after they have signed in with the old one. It ends their sessions, and both addresses get an email.",
      input: { ...id, version: Schema.String, email: Schema.String },
      output: OpenedPerson,
      who: changing,
      thing: "account",
    }),
    invite: operation({
      says: "Sends the email from `create`, also a second time, and gives them an account if they had none.",
      input: { ...id, ...versionSeen },
      output: Schema.Void,
      who: changing,
      many,
      waits: true,
      thing: "account",
    }),
    block: operation({
      says: "Keeps a person out, also on a site that is open to their address. It signs them out everywhere, and everything that is theirs stays.",
      input: { ...id, ...versionSeen },
      output: Schema.Struct({
        /** Their address, and those that they had before. */
        addresses: Schema.Array(Schema.String),
      }),
      who: { ...changing, business: true },
      thing: "account",
    }),
    unblock: operation({
      says: "Lets somebody sign in again who was blocked.",
      input: { ...id, ...versionSeen },
      output: Schema.Void,
      who: { ...changing, business: true },
      thing: "account",
    }),
    delete: operation({
      says: "Deletes a person with everything that belongs to them.",
      input: { ...id, ...versionSeen },
      output: Schema.Void,
      who: changing,
      many,
      thing: "account",
    }),

    sync: operation({
      says: "Saves the app's current details for a user, also when they are away.",
      input: AppUserSchema.fields,
      output: Person,
    }),
    delete_user: operation({
      says: "Erases the person identified by the app's user ID.",
      input: { userId: Schema.NonEmptyString },
      output: Schema.Void,
    }),
    find_or_add: operation({
      says: "The person whom something is for, such as an order. Whoever isn't known by the address is added without an account.",
      input: {
        email: Schema.NullOr(Schema.String),
        name: Schema.NullOr(Schema.String),
        phone: Schema.NullOr(Schema.String),
        /** One of the site's. */
        language: Schema.NullOr(Schema.String),
      },
      output: Schema.Struct(id),
      who: { modules: true },
    }),
  },
  hooks: {
    claimed: hook({
      says: "A user of the app verified an address that no other user has. Move the guest's purchases and anything they own to this account.",
      input: { account: Schema.String, email: Schema.String, person: Schema.NullOr(Schema.String) },
      output: Schema.Void,
    }),
    visiting: hook({
      says: "An app user is here with a guest cookie. Bring over the browser's cart without claiming purchases.",
      input: { account: Schema.String, guest: Schema.String },
      output: Schema.Void,
    }),
    moved: hook({
      says: "Somebody signs in, and has proven this address. Give them what belonged to the guest of this browser, if there was one, unless it names another address.",
      input: { guest: Schema.NullOr(Schema.String), account: Schema.String, email: Schema.String },
      output: Schema.Void,
    }),
    erased: hook({
      says: "A person goes, and their row is still there. Delete what is theirs, or refuse with a sentence for them and for staff. What a guest did with one of their addresses is theirs too.",
      input: { ...subject, restoring: Schema.optionalKey(Schema.Boolean) },
      output: Schema.Void,
    }),
    copied: hook({
      says: "Return this person's data under your module's name. Leave out secrets and other people's details. Answer erased too.",
      input: subject,
      output: Schema.Struct({
        ...Copy.fields,
        /** Notes on things that only this module can match to the person. */
        notes: Schema.optionalKey(Schema.Array(Values)),
      }),
      reads: true,
    }),
    readdressed: hook({
      says: "Somebody has another email address from now on. Write to it, wherever you kept the old one for them, and make new secrets for the links that you have sent there.",
      input: { ...owner, before: Schema.NullOr(Schema.String), now: Schema.NullOr(Schema.String) },
      output: Schema.Void,
    }),
    opens: hook({
      says: "A member of staff sets the address with which somebody signs in. Name what this account shows of yours, or would show afterwards, and what somebody needs to see the same in Studio.",
      input: owner,
      output: Schema.Array(
        Schema.Struct({
          needs: PermissionSchema,
          /** What staff call it, such as "Orders". */
          label: SaidSchema,
        }),
      ),
      reads: true,
    }),
    sets: hook({
      says: "Staff narrow the list of people. Name the sets of people that you know, such as those who have bought.",
      input: {},
      output: Schema.Array(
        Schema.Struct({
          /** What `where` calls it after `in.`, such as `buyers`. */
          name: Schema.String,
          needs: PermissionSchema,
          /** SQL that is true for whoever is in it, and calls the person `accounts.id`. */
          isIn: Schema.String,
        }),
      ),
      reads: true,
    }),
    referencesChanged: hook({
      says: "An account now points to different records, or a deleted record lost its references.",
      input: {
        subject: Schema.Union([
          Schema.Struct({ account: Schema.String }),
          Schema.Struct({ collection: Schema.String, id: Schema.String }),
        ]),
      },
      output: Schema.Void,
    }),
    joins: hook({
      says: "A member of staff lets somebody belong to these records. Name what that opens for them, and what a member of staff needs to see the same in Studio.",
      input: { collection: Schema.String, ids: Schema.Array(Schema.String) },
      output: Schema.Array(Schema.Struct({ needs: PermissionSchema, label: SaidSchema })),
      reads: true,
    }),
    section: hook({
      says: "Somebody looks at their account page. Show what they have here, each part as a `<section>` with a heading.",
      input: {
        account: Schema.String,
        /** The language of the page. */
        language: Schema.String,
      },
      output: Schema.Array(Schema.instanceOf(Html)),
      reads: true,
    }),
  },
});

/** What staff sort people into, such as "Wholesale". A person can be in several. */
export const groups = contract("groups", {
  operations: {
    list: operation({
      says: "All groups, with how many people are in each.",
      input: {},
      output: Schema.Array(Schema.Struct({ ...Group.fields, people: Schema.Int })),
      who: reading,
      reads: true,
    }),
    of: operation({
      says: "The groups that a person is in.",
      input: id,
      output: Schema.Array(Group),
      who: { modules: true },
      reads: true,
    }),
    create: operation({
      says: "Makes a group. Its name is refused as a `duplicate` if there is one.",
      input: { name: Schema.String },
      output: Schema.Struct(id),
      who: changing,
      thing: "group",
    }),
    rename: operation({
      says: "Gives a group another name.",
      input: { ...id, name: Schema.String },
      output: Schema.Void,
      who: changing,
      thing: "group",
    }),
    delete: operation({
      says: "Deletes a group. The people in it stay.",
      input: id,
      output: Schema.Void,
      who: changing,
      thing: "group",
    }),
    change: operation({
      says: "Changes one person's groups together. Send only the memberships that changed.",
      input: {
        ...id,
        join: Schema.Array(Schema.String),
        leave: Schema.Array(Schema.String),
        /** Make and join a group in the same save. Keep this UUID when retrying. */
        create: Schema.optionalKey(
          Schema.Struct({
            once: Schema.String.check(Schema.isUUID()),
            name: Schema.String,
          }),
        ),
      },
      output: Schema.Void,
      who: changing,
      thing: "memberships",
    }),
    join: operation({
      says: "Puts a person into a group.",
      input: { ...id, group: Schema.String },
      output: Schema.Void,
      who: changing,
      many: { list: "accounts.list" },
      thing: "group_member",
    }),
    leave: operation({
      says: "Takes a person out of a group.",
      input: { ...id, group: Schema.String },
      output: Schema.Void,
      who: changing,
      many: { list: "accounts.list" },
      thing: "group_member",
    }),
  },
});

/** What `site.rateLimit` asks. This module answers it, because it knows who is visiting. */
export const limits = contract("limits", {
  operations: {
    take: operation({
      says: "Counts something that somebody does, and refuses with `too_many` if it was too often.",
      input: {
        /** Chosen by the site. Each name has a count of its own. */
        name: Schema.String,
        times: Schema.Int.check(Schema.isGreaterThan(0)),
        per: Schema.Literals(["minute", "hour", "day"]),
        /** Who does it. `null` is the visitor. */
        for: Schema.NullOr(Schema.String),
      },
      output: Schema.Void,
      who: { visitor: true },
      // A page that counts its visitors must still open in a preview.
      inPreview: true,
      // It keeps its count when it refuses, so nothing around it may take that back.
      waits: true,
      log: "never",
    }),
  },
});
