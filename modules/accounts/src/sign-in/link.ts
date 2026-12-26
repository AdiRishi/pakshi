import { signInPage } from "@repo/definition/wire";
import { isAddress } from "@repo/email";
import { Call, Refusal, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { accountSettings, cleanEmail, findAccountByEmail } from "../people/rows.ts";
import { startProven } from "./attempt.ts";

export const linkPath = `${signInPage}/link` as const;

/**
 * For the command line, whose user already has power over everything. It lets somebody try a site
 * that can't send its codes yet.
 */
export const linkForAccount = Effect.fn("linkForAccount")(function* (text: string) {
  const { join } = yield* accountSettings;
  const { name, pages } = (yield* Call).release.definition;
  const email = cleanEmail(text);
  if (!isAddress(email))
    return yield* new Refusal({ code: "invalid", message: `"${text}" isn't an email address.` });
  if (join === "invited" && !(yield* findAccountByEmail(email)))
    return yield* new Refusal({
      code: "not_found",
      message: `${email} has no account at ${name}, where only people who were invited can sign in.`,
      fix: "Add them in Studio under People, and try again.",
    });
  const { address } = yield* Site;
  const { secret, expiresAt } = yield* startProven(
    email,
    new URL(pages.afterSignIn ?? "/", address).href,
  );
  const url = new URL(linkPath, address);
  url.searchParams.set("token", secret);
  return { url: url.href, expiresAt };
});
