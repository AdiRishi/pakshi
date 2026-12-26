import type { Reader } from "@repo/definition/texts";
import { Email } from "@repo/email";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { codeEmail, strangerEmail } from "../emails.ts";
import { findAccountByEmail } from "../people/rows.ts";

/**
 * Sends the code. On a site for invited people, a stranger gets an email without one. The page says
 * the same to both and takes as long, so it tells nobody who has an account.
 */
export const emailCode = Effect.fnUntraced(function* (
  to: string,
  { code, expires }: { readonly code: string; readonly expires: number },
  reader: Reader,
) {
  const { name: site, accounts } = (yield* Call).release.definition;
  const account = yield* Effect.orDie(findAccountByEmail(to));
  const isStranger = accounts?.join === "invited" && !account;
  const { tell } = yield* Email;
  const sending = { to, reader, secret: { until: expires } };
  yield* isStranger
    ? tell(strangerEmail, { site }, sending)
    : tell(codeEmail, { site, code }, sending);
});
