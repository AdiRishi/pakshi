import { signInPage, type AppUser } from "@repo/definition/wire";
import {
  refuseToRun,
  type Checked,
  type Changes,
  type KeptAs,
  type New,
  type Read,
  type Say,
  type Simplify,
  type Unavailable,
  type Where,
  type Field,
  type Fields,
  type ValueObject,
  type Wrong,
} from "@repo/module/site";

import { currentContext } from "../calling/context.ts";
import { encodeFields, encodeFilter } from "../data/encode.ts";
import { everything, listingOf, type PageOptions, showPage } from "../data/pages.ts";
import type { Everything, Page, Paged } from "../data/reads.ts";
import type { Language, SiteDefinition } from "../definition/site-definition.ts";
import { whoIsHere } from "../page/who-is-here.ts";
import type { Scope } from "../scope.ts";
import {
  type Passkeys,
  passkeysClient,
  type SignIn,
  signInClient,
  signOutWith,
} from "./sign-in.ts";

type AccountFields<S extends SiteDefinition> = S["accounts"] extends {
  fields: infer F extends Fields;
}
  ? F
  : {};
/** Which of the details that Pakshi keeps for each person everybody has to give. */
type Needed<S extends SiteDefinition> = S["accounts"] extends {
  readonly required: readonly (infer N extends "name" | "phone")[];
}
  ? N
  : never;
type Given<S extends SiteDefinition> = { readonly [N in Needed<S>]: string };
type UsesApp<S extends SiteDefinition> = S["accounts"] extends object
  ? "join" extends keyof S["accounts"]
    ? false
    : true
  : false;
type Identity<S extends SiteDefinition> =
  UsesApp<S> extends true ? Person & { readonly userId: string } : Account;
export type AccountOf<S extends SiteDefinition> = Simplify<
  Omit<Identity<S>, "language" | Needed<S>> & Given<S> & AboutOf<S> & Read<AccountFields<S>, false>
>;
type StaffFields<S extends SiteDefinition> = KeptAs<"read" | "hidden", AccountFields<S>>;
type InvitationDetails<S extends SiteDefinition> = Given<S> &
  Omit<New<AccountFields<S>>, StaffFields<S>>;
type InvitedAccount<S extends SiteDefinition> = Simplify<
  PersonOf<S> & { readonly email: string } & Pick<AccountOf<S>, StaffFields<S> & keyof AccountOf<S>>
>;
export type AccountCreated<S extends SiteDefinition> =
  | { readonly needsDetails: false; readonly account: AccountOf<S> }
  | (UsesApp<S> extends true
      ? never
      : {} extends InvitationDetails<S>
        ? never
        : { readonly needsDetails: true; readonly account: InvitedAccount<S> });
/** The same as the visitor sees it, for their own pages. What a page returns, they can read. */
export type OwnAccountOf<S extends SiteDefinition> = Simplify<
  Omit<Identity<S>, "language" | Needed<S>> &
    Given<S> &
    AboutOf<S> &
    Omit<Read<AccountFields<S>, false>, KeptAs<"hidden", AccountFields<S>>>
>;
/** Somebody whom a record or access belongs to, with or without an account. */
export type PersonOf<S extends SiteDefinition> = Simplify<
  Omit<Person, "language"> &
    (UsesApp<S> extends true ? { readonly userId?: string } : {}) &
    AboutOf<S> &
    Incomplete<AccountFields<S>>
>;
interface AboutOf<S extends SiteDefinition> {
  /** The language of their emails, or `null` for the first of the site. */
  readonly language: Language<S> | null;
}
/** Your own fields, where nobody has asked for what is required yet. */
type Incomplete<F extends Fields> = {
  readonly [K in keyof Read<F, false>]:
    | Read<F, false>[K]
    | (K extends keyof F ? (F[K] extends { hasDefault: true } ? never : null) : never);
};

/** Someone who can sign in on the website. Never a member of staff. */
export interface Account extends Person {
  readonly email: string;
}
/** Someone whom the site knows, such as whoever ordered on the phone. */
export interface Person {
  readonly id: string;
  /** `null` for somebody who never gave one. */
  readonly email: string | null;
  readonly name: string | null;
  readonly phone: string | null;
  readonly language: string | null;
}
type EveryAccount = {
  id: Field<"text", string, string, false>;
  email: Field<"text", string, string, false>;
  name: Field<"text", string, string, true>;
  phone: Field<"text", string, string, true>;
  language: Field<"text", string, string, true>;
};
/** What every person can have, for whoever writes it. */
type About<S extends SiteDefinition> = {
  readonly [N in UsesApp<S> extends true ? never : "name" | "phone"]?:
    | string
    | (N extends Needed<S> ? never : null);
} & {
  /** In which language of the site they get their emails. */
  readonly language?: Language<S> | null;
};
type AccountWhere<S extends SiteDefinition> = Where<EveryAccount> & Where<AccountFields<S>>;
export type Accounts<S extends SiteDefinition> =
  UsesApp<S> extends true ? Pick<VisitorAccounts<S>, "current" | "save"> : VisitorAccounts<S>;
interface VisitorAccounts<S extends SiteDefinition> {
  /**
   * The visitor's account, or `null` if they aren't signed in. For what only somebody with an account may
   * do, write `signedIn: true` on the query or the action. A field with `visitor: "hidden"` isn't in it.
   * `site.system.accounts.get({ id })` has it.
   */
  current(): Promise<OwnAccountOf<S> | null>;
  /**
   * Changes the visitor's own account, for a form on a page of your own. It takes `name`, `phone`,
   * `language` and the fields that people fill in themselves. A field with `visitor` or `changeNeeds` is
   * refused, and the email address has a page of its own, because the new one needs a code.
   */
  save(
    changes: About<S> & Omit<Changes<AccountFields<S>>, StaffFields<S>>,
  ): Promise<OwnAccountOf<S>>;
  /** For a sign-in page of your own. Name it in `pages: { signIn: "/welcome" }`. */
  readonly signIn: SignIn;
  /** Where the visitor can sign in without a code. `useNewPasskey` of `pakshi/react` adds one. */
  readonly passkeys: Passkeys;
  /** Signs the visitor out, for an action. With `everywhere`, on all their phones and computers. */
  signOut(options?: { readonly everywhere?: boolean }): Promise<void>;
  readonly get: Wrong<Say<"anybodysAccount">>;
  readonly list: Wrong<Say<"anybodysAccount">>;
  readonly all: Wrong<Say<"anybodysAccount">>;
  readonly add: Wrong<Say<"anybodysAccount">>;
  readonly update: Wrong<Say<"anybodysAccount">>;
}
export type AccountsSystem<S extends SiteDefinition> =
  UsesApp<S> extends true
    ? Pick<Directory<S>, "list" | "all" | "update"> & {
        /** Use userId when people share an address. Only a verified address finds a user. */
        get(
          who: { readonly id: string } | { readonly userId: string } | { readonly email: string },
        ): Promise<AccountOf<S> | null>;
        /** Update a user immediately instead of waiting for their next visit. */
        sync(user: AppUser): Promise<AccountOf<S>>;
        /** Erase their account and everything Studio would erase. Do this before reusing a user ID. */
        delete(who: { readonly userId: string }): Promise<void>;
      }
    : Directory<S>;
interface Directory<S extends SiteDefinition> {
  /** An account by ID or email, or `null` for guests and people missing required details. */
  get(who: { readonly id: string } | { readonly email: string }): Promise<AccountOf<S> | null>;
  /**
   * One page of accounts with all required details, the newest first. For who may open something, use
   * `site.system.access.holders`.
   */
  list<const W extends AccountWhere<S>, T extends boolean = false, Many extends number = never>(
    options: Paged<T, Many> & {
      /** As in `{ city: "Leeds", name: { contains: "ann" }, wantsLetters: true }`. Every line must match. */
      where?: W & Checked<W, AccountWhere<S>>;
    },
  ): Promise<Page<AccountOf<S>, T>>;
  /** @deprecated */
  list(): Unavailable<Say<"noLimit">>;
  /** All of them: `await` it for a list of up to 1,000, or loop with `for await`. */
  all<const W extends AccountWhere<S>>(options?: {
    where?: W & Checked<W, AccountWhere<S>>;
  }): Everything<AccountOf<S>>;
  /**
   * For someone who hasn't signed in yet, such as a caller. They sign in with this email later. Pass
   * your own required account fields too. If they have an account, you get that one, unchanged. If
   * they only ordered before, these values fill in what is missing. An existing invitation with
   * missing details is refused with `invalid`. Use `update` to supply those details.
   */
  add(
    person: { readonly email: string } & Given<S> & About<S> & New<AccountFields<S>>,
    options?: {
      /**
       * Sends the invitation that Studio sends: an email that says how to sign in, with a link. Nobody
       * who had an account gets one, so a handler can run again.
       *
       * Say who invites with `from`, as in "Mira Lal has made you an account". A `subject` and a
       * `text` of your own stand in place of the usual ones. The button and how to sign in stay.
       */
      invite?: boolean | Invitation;
      /**
       * Also adds somebody whose mailbox a blocked person reads too, such as a child with
       * `family+asha@`. Without it, `add` refuses them with `not_allowed`. Only pass it if a person
       * decided that it is somebody else.
       */
      isSomebodyElse?: boolean;
    },
  ): Promise<AccountOf<S>>;
  /** Changes everything but the address. For an incomplete invitation, supply all missing details. */
  update(id: string, changes: About<S> & Changes<AccountFields<S>>): Promise<AccountOf<S>>;
  /**
   * Keeps somebody out, also if the site is open to their address, and signs them out everywhere.
   * What is theirs stays. `get` and `list` don't give them any more, and `add` refuses them. Nobody
   * can make a new account in the same mailbox either, such as with `ann+2@`. Accounts that are there
   * already go on. It answers with every address that they have had, for lists of your own.
   */
  block(id: string): Promise<{ readonly addresses: readonly string[] }>;
  /** Lets them sign in again. */
  unblock(id: string): Promise<void>;
}

/** Words for one invitation, in the language of whoever gets it. */
export interface Invitation {
  /** Who invites, such as a teacher. Without it, the site does. */
  readonly from?: string;
  readonly subject?: string;
  /** Plain paragraphs. */
  readonly text?: string;
}

/** An account with the fields of any site. */
type FoundAccount = Person & ValueObject;

/** Pakshi's own page, unless the site has one. */
export const signInPath = ({ pages }: Scope["definition"]) => pages.signIn ?? signInPage;

const anybody = () => refuseToRun("anybodysAccount");

/** Puts the site's own fields and what every account has into wire form. */
export function encodeAccount({ accounts }: Scope["definition"], values: ValueObject) {
  const files: File[] = [];
  const text = { kind: "text" } as const;
  const known = { email: text, name: text, phone: text, language: text };
  const fields = { ...accounts?.fields, ...known };
  return { values: encodeFields(fields, values, { name: "accounts", files }), files };
}

export function accountsClient(scope: Scope) {
  const { ask, definition } = scope;
  return {
    current: async (): Promise<FoundAccount | null> => whoIsHere(currentContext()),
    async save(changes: ValueObject): Promise<FoundAccount> {
      const { values, files } = encodeAccount(definition, changes);
      return ask("accounts.save", { changes: values }, files);
    },
    signIn: signInClient(scope),
    passkeys: passkeysClient(scope),
    signOut: signOutWith(scope),
    get: anybody,
    list: anybody,
    all: anybody,
    add: anybody,
    update: anybody,
  };
}

/** Session providers return other fields that the Runtime doesn't accept. */
export function appUserFields({ id, email, emailVerified, name, phone }: AppUser) {
  return {
    id,
    email,
    emailVerified,
    ...(name !== undefined && { name }),
    ...(phone !== undefined && { phone }),
  };
}

export function accountsSystem({ ask, definition }: Scope) {
  const encode = (values: ValueObject) => encodeAccount(definition, values);

  const read = async (
    { where = {} }: { readonly where?: ValueObject },
    listing: ReturnType<typeof listingOf>,
  ) =>
    showPage<FoundAccount, boolean>(
      await ask("accounts.page", { where: encodeFilter("accounts", where), ...listing }),
    );

  return {
    sync: async (user: AppUser) => ask("accounts.sync", appUserFields(user)),
    delete: async (who: { readonly userId: string }) => ask("accounts.delete_user", who),
    get: async (
      who: { readonly id: string } | { readonly userId: string } | { readonly email: string },
    ): Promise<FoundAccount | null> => ask("accounts.get", { by: who }),
    list: async (options: PageOptions & { readonly where?: ValueObject } = {}) =>
      read(options, listingOf(options)),
    all: (options: { readonly where?: ValueObject } = {}) =>
      everything("accounts", (listing) => read(options, listing)),
    async add(
      person: ValueObject,
      {
        invite = false,
        isSomebodyElse = false,
      }: { readonly invite?: boolean | Invitation; readonly isSomebodyElse?: boolean } = {},
    ): Promise<FoundAccount> {
      const { values, files } = encode(person);
      const invitation = invite === true ? {} : invite || null;
      return ask("accounts.add", { person: values, invite: invitation, isSomebodyElse }, files);
    },
    async update(id: string, changes: ValueObject): Promise<FoundAccount> {
      const { values, files } = encode(changes);
      return ask("accounts.update", { id, changes: values }, files);
    },
    block: async (id: string) => ask("accounts.block", { id }),
    unblock: async (id: string) => ask("accounts.unblock", { id }),
  };
}
