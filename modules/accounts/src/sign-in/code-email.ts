import { Email } from "@repo/email";
import { Call, type TextLanguage } from "@repo/module/runtime";
import type { Texts } from "@repo/pages";
import * as Effect from "effect/Effect";

import { findByEmail } from "../people/rows.ts";
import { codeMinutes, showCode } from "./attempt.ts";

interface Words {
  readonly subject: string;
  readonly text: string;
}

const codeWords = (code: string, site: string): Texts<Words> => ({
  en: {
    subject: `${code} is your code for ${site}`,
    text: `Your code for ${site} is ${code}. It works for ${codeMinutes} minutes, in the browser where you asked for it.

Never give it to anybody. Nobody from ${site} will ask you for it.

If you didn't ask for a code, you can ignore this email.`,
  },
  fr: {
    subject: `${code} est votre code pour ${site}`,
    text: `Votre code pour ${site} est ${code}. Il est valable ${codeMinutes} minutes, dans le navigateur où vous l'avez demandé.

Ne le donnez à personne. Personne de ${site} ne vous le demandera.

Si vous n'avez pas demandé de code, vous pouvez ignorer cet e-mail.`,
  },
});

const strangerWords = (site: string): Texts<Words> => ({
  en: {
    subject: `Signing in to ${site}`,
    text: `Somebody, perhaps you, tried to sign in to ${site} with this address.

There is no account for this address, and only people who were invited have one. If you were invited, sign in with the address that the invitation was for.

If it wasn't you, you can ignore this email.`,
  },
  fr: {
    subject: `Connexion à ${site}`,
    text: `Quelqu'un, peut-être vous, a essayé de se connecter à ${site} avec cette adresse.

Il n'y a pas de compte pour cette adresse, et seules les personnes invitées en ont un. Si vous avez reçu une invitation, connectez-vous avec l'adresse à laquelle elle est arrivée.

Si ce n'était pas vous, vous pouvez ignorer cet e-mail.`,
  },
});

/**
 * Sends the code. On a site for invited people, a stranger gets an email without one. The page says
 * the same to both and takes as long, so it tells nobody who has an account.
 */
export const emailCode = Effect.fnUntraced(function* (
  to: string,
  { code, expires }: { readonly code: string; readonly expires: number },
  language: TextLanguage,
) {
  const { name, accounts } = (yield* Call).release.definition;
  const account = yield* Effect.orDie(findByEmail(to));
  const isStranger = accounts?.join === "invited" && !account;
  const words = isStranger ? strangerWords(name) : codeWords(showCode(code), name);
  yield* (yield* Email).send({ to, ...words[language], secret: { until: expires } });
});
