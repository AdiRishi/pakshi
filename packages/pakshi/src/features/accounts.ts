import { signInPage } from "@repo/definition/wire";
import type {
  Checked,
  Changes,
  New,
  Read,
  Simplify,
  Where,
  Field,
  Fields,
  ValueObject,
} from "@repo/module/site";

import { currentContext, requireVisitor } from "../calling/context.ts";
import { signInRedirect } from "../calling/redirect.ts";
import type { Page } from "../data/client-types.ts";
import { largestPage, pageSize, type ListOptions } from "../data/client.ts";
import { encodeFields, encodeFilter } from "../data/encode.ts";
import type { SiteDefinition } from "../definition/site-definition.ts";
import type { Scope } from "../scope.ts";

type AccountFields<S extends SiteDefinition> = S["accounts"] extends {
  fields: infer F extends Fields;
}
  ? F
  : {};
export type AccountOf<S extends SiteDefinition> = Simplify<Account & Read<AccountFields<S>, false>>;

/** Someone who signed in on the website. Never a member of staff. */
export interface Account {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
}
type EveryAccount = {
  id: Field<"text", string, string, false>;
  email: Field<"text", string, string, false>;
  name: Field<"text", string, string, true>;
};
type AccountWhere<S extends SiteDefinition> = Where<EveryAccount> & Where<AccountFields<S>>;
export interface Accounts<S extends SiteDefinition> {
  /** The visitor's account, or `null` if they aren't signed in. Always `null` in src/handlers. */
  current(): Promise<AccountOf<S> | null>;
  /** The visitor's account. Sends anyone else to the sign-in page and back. */
  require(): Promise<AccountOf<S>>;
  get(who: string | { readonly email: string }): Promise<AccountOf<S> | null>;
  /**
   * One page of all accounts, the newest first. It doesn't check who asks, so in a page look first
   * whether this visitor may see everybody. For who may open something, use `site.system.access.holders`.
   */
  list<const W extends AccountWhere<S>>(options?: {
    /** As in `{ city: "Leeds", name: { contains: "ann" }, wantsLetters: true }`. Every line must match. */
    where?: W & Checked<W, AccountWhere<S>>;
    /** Up to 100. The default is 25. */
    limit?: number;
    cursor?: string | null;
  }): Promise<Page<AccountOf<S>>>;
  /** Every match, for a `for await` loop in a job. */
  all<const W extends AccountWhere<S>>(options?: {
    where?: W & Checked<W, AccountWhere<S>>;
  }): AsyncIterable<AccountOf<S>>;
  /**
   * For someone who hasn't signed in yet, such as a caller. They sign in with this email later. Pass
   * your own required account fields too. If they have an account, you get that one, unchanged.
   */
  add(
    person: { readonly email: string; readonly name?: string } & New<AccountFields<S>>,
    options?: {
      /**
       * Sends the invitation that Studio sends: an email that says how to sign in, with a link. Nobody
       * who had an account gets one, so a handler can run again.
       *
       * Say who invites with `from`, as in "Mira Lal has made you an account". A `subject` and a
       * `text` of your own stand in place of the usual ones. The button and how to sign in stay.
       */
      invite?: boolean | Invitation;
    },
  ): Promise<AccountOf<S>>;
  /** Changes the name or your own account fields, also those that the person can't change themselves. */
  update(
    id: string,
    changes: { readonly name?: string } & Changes<AccountFields<S>>,
  ): Promise<AccountOf<S>>;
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
type FoundAccount = Account & ValueObject;

/** Pakshi's own page, unless the site has one. */
export const signInPath = ({ pages }: Scope["definition"]) => pages.signIn ?? signInPage;

export function accountsClient({ ask, definition }: Scope) {
  const current = async (): Promise<FoundAccount | null> =>
    currentContext().visitor ? ask("accounts.current", {}) : null;
  /** The site's own fields, and the name and email that every account has. */
  const encode = (values: ValueObject) => {
    const files: File[] = [];
    const known = { email: { kind: "text" }, name: { kind: "text" } } as const;
    const fields = { ...definition.accounts?.fields, ...known };
    return { values: encodeFields(fields, values, { name: "accounts", files }), files };
  };

  const list = async ({
    where = {},
    limit = pageSize,
    cursor = null,
  }: Pick<ListOptions, "where" | "limit" | "cursor"> = {}): Promise<Page<FoundAccount>> =>
    ask("accounts.page", {
      where: encodeFilter("accounts", where),
      limit,
      cursor,
    });

  return {
    current,
    async require() {
      requireVisitor("A handler has no visitor. Use site.accounts.get(accountId).");
      const account = await current();
      if (!account) throw signInRedirect(currentContext(), signInPath(definition));
      return account;
    },
    get: async (who: string | { readonly email: string }): Promise<FoundAccount | null> =>
      ask("accounts.get", {
        by: who instanceof Object ? { email: who.email } : { id: who },
      }),
    list,
    async *all({ where }: Pick<ListOptions, "where"> = {}) {
      let cursor: string | null = null;
      do {
        const page = await list({ ...(where && { where }), limit: largestPage, cursor });
        yield* page.items;
        cursor = page.nextCursor;
      } while (cursor !== null);
    },
    async add(
      person: ValueObject,
      { invite = false }: { readonly invite?: boolean | Invitation } = {},
    ): Promise<FoundAccount> {
      const { values, files } = encode(person);
      const invitation = invite === true ? {} : invite || null;
      return ask("accounts.add", { person: values, invite: invitation }, files);
    },
    async update(id: string, changes: ValueObject): Promise<FoundAccount> {
      const { values, files } = encode(changes);
      return ask("accounts.update", { id, changes: values }, files);
    },
  };
}
