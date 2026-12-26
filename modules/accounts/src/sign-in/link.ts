import { isEmailAddress } from "@repo/definition/values";
import { signInPage } from "@repo/definition/wire";
import { Call, isSignedBy, lineFor, Refusal, sign, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { addAccount } from "../people/by-site.ts";
import { accountSettings, cleanEmail, findAccountByEmail, pakshiSignIn } from "../people/rows.ts";
import { personThing } from "../people/thing.ts";
import { forStaff } from "../texts/staff/index.ts";
import { Auth } from "./auth.ts";
import { codeFor } from "./code.ts";

export const linkPath = `${signInPage}/link` as const;

const claim = (email: string, code: string) => JSON.stringify(["sign-in link", email, code]);

/**
 * What a link signs somebody in with, or `null` if this site didn't make it. Without the signature, a
 * stranger could make one with a code for their own address, and whoever opens it would be in the
 * account of the stranger.
 */
export const readLink = Effect.fnUntraced(function* ({ searchParams }: URL) {
  const { key } = yield* Auth;
  const [email = "", code = "", proof = ""] = ["email", "code", "proof"].map(
    (name) => searchParams.get(name) ?? "",
  );
  return isSignedBy(key, proof, claim(email, code)) ? { email, code } : null;
});

/**
 * For the command line, whose user already has power over everything. It lets somebody try a site
 * that can't send its codes yet, so the link has the code. The activity log says that it was made.
 * `invites` also makes an account for whoever has to be invited.
 */
export const linkForAccount = Effect.fn("linkForAccount")(function* (
  text: string,
  { invites = false }: { readonly invites?: boolean } = {},
) {
  yield* pakshiSignIn;
  yield* accountSettings;
  const { name } = (yield* Call).release.definition;
  const email = cleanEmail(text);
  if (!isEmailAddress(email))
    return yield* new Refusal({ code: "invalid", message: `"${text}" isn't an email address.` });
  const url = new URL(linkPath, (yield* Site).address);
  const makeCode = Effect.orDie(codeFor({ url, headers: new Headers() }, email));
  let made = yield* makeCode;
  if (!made && invites) {
    yield* addAccount({ person: { email }, invite: null, isSomebodyElse: false });
    made = yield* makeCode;
  }
  if (!made)
    return yield* new Refusal({
      code: "not_found",
      message: `${email} can't sign in at ${name}, which isn't open to everybody.`,
      fix: "Add them in Studio under People, and try again.",
    });
  const account = yield* findAccountByEmail(email);
  const { statement } = yield* lineFor({
    operation: "accounts.link",
    did: "accounts.staff.did.accounts.link",
    thing: account
      ? { ...personThing(account), fields: {} }
      : {
          kind: "person",
          id: null,
          name: forStaff.said("link.newcomer"),
          needs: "people.read",
          fields: {},
        },
  });
  yield* statement;
  const { code } = made;
  const proof = sign((yield* Auth).key, claim(email, code));
  url.search = new URLSearchParams({ email, code, proof }).toString();
  return { url: url.href, expiresAt: made.expiresAt };
});
