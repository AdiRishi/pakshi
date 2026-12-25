import { Email } from "@repo/email";
import { chooseLanguage, type Texts } from "@repo/pages";
import { Call, Refusal, Site } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { signInPath } from "../pages/sign-in.ts";
import { accountSettings } from "./rows.ts";

interface Invitation {
  readonly site: string;
  readonly email: string;
  readonly link: string;
  /** They get a code. Otherwise they need a Google account with this address. */
  readonly byEmail: boolean;
}

const words = ({
  site,
  email,
  link,
  byEmail,
}: Invitation): Texts<Record<"subject" | "text", string>> => ({
  en: {
    subject: `You have an account at ${site}`,
    text: `You have an account at ${site} now. Sign in here:

${link}

${
  byEmail
    ? `Use this email address, ${email}. You then get a code by email, so you don't need a password.`
    : `Use your Google account with this email address, ${email}.`
}

If you didn't expect this email, you can ignore it.`,
  },
  fr: {
    subject: `Vous avez un compte chez ${site}`,
    text: `Vous avez maintenant un compte chez ${site}. Connectez-vous ici :

${link}

${
  byEmail
    ? `Utilisez cette adresse e-mail, ${email}. Vous recevrez ensuite un code par e-mail : pas besoin de mot de passe.`
    : `Utilisez votre compte Google avec cette adresse e-mail, ${email}.`
}

Si vous n'attendiez pas cet e-mail, vous pouvez l'ignorer.`,
  },
});

/** Before there is an account, because nobody would hear about it on a site without email. */
export const checkInvitations = Effect.gen(function* () {
  if ((yield* Call).release.definition.email) return;
  return yield* new Refusal({
    code: "invalid",
    message: "An invitation is an email, and this site doesn't send any.",
    fix: 'Add email: { from: "hello@your-domain.example" } to defineSite in src/site.ts, or leave out invite.',
    words: {
      en: "This website doesn't send emails, so it can't send an invitation.",
      fr: "Ce site n'envoie pas d'e-mails, donc pas d'invitation non plus.",
    },
  });
});

/** Tells somebody that they have an account, in the main language of the site. */
export const emailInvitation = Effect.fnUntraced(function* (email: string) {
  const { name, languages, pages } = (yield* Call).release.definition;
  const { signInWith } = yield* accountSettings;
  const link = new URL(pages.signIn ?? signInPath, (yield* Site).address).href;
  const byEmail = signInWith.includes("email");
  const language = chooseLanguage("", languages).texts;
  yield* (yield* Email).send({
    to: email,
    ...words({ site: name, email, link, byEmail })[language],
  });
});
