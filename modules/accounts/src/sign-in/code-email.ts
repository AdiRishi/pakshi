import type { Reader } from "@repo/definition/texts";
import { Email } from "@repo/email";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { findByEmail } from "../people/rows.ts";
import { forVisitors } from "../texts/index.ts";
import { codeMinutes, showCode } from "./attempt.ts";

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
  const account = yield* Effect.orDie(findByEmail(to));
  const isStranger = accounts?.join === "invited" && !account;
  const say = forVisitors.in(reader);
  const about = { site, code: showCode(code), minutes: codeMinutes };
  const email = isStranger
    ? { subject: say("mail.stranger", { site }), text: say("mail.strangerText", { site }) }
    : { subject: say("mail.code", about), text: say("mail.codeText", about) };
  yield* (yield* Email).send({ to, ...email, secret: { until: expires } });
});
