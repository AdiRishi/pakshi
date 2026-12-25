import { encodeFields } from "../data/encode.ts";
import type { Changes, New, Read, Simplify } from "../data/field-values.ts";
import type { Fields } from "../data/fields.ts";
import type { ValueObject } from "../data/value.ts";
import type { SiteDefinition } from "../definition/site-definition.ts";
import { currentContext, requireVisitor } from "../runtime/context.ts";
import { signInRedirect } from "../runtime/redirect.ts";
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
export interface Accounts<S extends SiteDefinition> {
  /** The visitor's account, or `null` if they aren't signed in. Always `null` in src/handlers. */
  current(): Promise<AccountOf<S> | null>;
  /** The visitor's account. Sends anyone else to the sign-in page and back. */
  require(): Promise<AccountOf<S>>;
  get(who: string | { readonly email: string }): Promise<AccountOf<S> | null>;
  /** For someone who hasn't signed in yet, such as a caller. They sign in with this email later. Pass your own required account fields too. If they have an account, you get that one, unchanged. */
  add(
    person: { readonly email: string; readonly name?: string } & New<AccountFields<S>>,
  ): Promise<AccountOf<S>>;
  /** Changes the name or your own account fields, also those that are `readOnly` for visitors. */
  update(
    id: string,
    changes: { readonly name?: string } & Changes<AccountFields<S>>,
  ): Promise<AccountOf<S>>;
}

/** Pakshi's own page, unless the site has one. */
export const signInPath = ({ pages }: Scope["definition"]) => pages.signIn ?? "/pakshi/sign-in";

export function accountsClient({ ask, definition }: Scope) {
  const current = async () =>
    currentContext().visitor ? ask<ValueObject | null>("accounts.current", {}) : null;
  /** The site's own fields, and the name and email that every account has. */
  const encode = (values: ValueObject) => {
    const files: File[] = [];
    const known = { email: { kind: "text" }, name: { kind: "text" } } as const;
    const fields = { ...definition.accounts?.fields, ...known };
    return { values: encodeFields(fields, values, { name: "accounts", files }), files };
  };

  return {
    current,
    async require() {
      requireVisitor("A handler has no visitor. Use site.accounts.get(accountId).");
      const account = await current();
      if (!account) throw signInRedirect(currentContext(), signInPath(definition));
      return account;
    },
    get: async (who: string | { readonly email: string }) =>
      ask<ValueObject | null>("accounts.get", {
        by: who instanceof Object ? { email: who.email } : { id: who },
      }),
    async add(person: ValueObject) {
      const { values, files } = encode(person);
      return ask<ValueObject & Pick<Account, "id">>("accounts.add", { person: values }, files);
    },
    async update(id: string, changes: ValueObject) {
      const { values, files } = encode(changes);
      return ask<ValueObject>("accounts.update", { id, changes: values }, files);
    },
  };
}
