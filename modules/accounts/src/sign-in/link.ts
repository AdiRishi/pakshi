import { signInPage } from "@repo/definition/wire";
import { isAddress } from "@repo/email";
import { Call, lineFor, Refusal, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { accountSettings, cleanEmail, findAccountByEmail } from "../people/rows.ts";
import { personThing } from "../people/thing.ts";
import { forStaff } from "../texts/staff/index.ts";
import { codeFor } from "./code.ts";

export const linkPath = `${signInPage}/link` as const;

/**
 * For the command line, whose user already has power over everything. It lets somebody try a site
 * that can't send its codes yet, so the link has the code. The activity log says that it was made.
 */
export const linkForAccount = Effect.fn("linkForAccount")(function* (text: string) {
  yield* accountSettings;
  const { name } = (yield* Call).release.definition;
  const email = cleanEmail(text);
  if (!isAddress(email))
    return yield* new Refusal({ code: "invalid", message: `"${text}" isn't an email address.` });
  const url = new URL(linkPath, (yield* Site).address);
  const made = yield* Effect.orDie(codeFor({ url, headers: new Headers() }, email));
  if (!made)
    return yield* new Refusal({
      code: "not_found",
      message: `${email} has no account at ${name}, where only people who were invited can sign in.`,
      fix: "Add them in Studio under People, and try again.",
    });
  const account = yield* findAccountByEmail(email);
  const { statement } = yield* lineFor({
    operation: "accounts.link",
    did: "accounts.staff.did.accounts.link",
    thing: account
      ? { ...personThing(account), fields: {} }
      : { kind: "person", id: null, name: forStaff.said("link.newcomer"), fields: {} },
  });
  yield* statement;
  url.search = new URLSearchParams({ email, code: made.code }).toString();
  return { url: url.href, expiresAt: made.expiresAt };
});
