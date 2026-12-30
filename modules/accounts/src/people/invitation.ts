import { chooseLanguage, pickLanguage } from "@repo/definition/texts";
import { signInPage } from "@repo/definition/wire";
import { Email } from "@repo/email";
import { Call, Database, Site } from "@repo/module/runtime";
import { inLanguage } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { invitationEmail } from "../emails.ts";
import { type AccountRow, accountSettings } from "./rows.ts";

/** Words for one invitation. Without them, it says what staff or Pakshi say in every one. */
export interface Inviting {
  /** Who invites. Without it, the site does. */
  readonly from?: string | undefined;
  readonly subject?: string | undefined;
  /** Its first sentences. How to sign in stands below them in any case. */
  readonly text?: string | undefined;
}

/** The page where people sign in, which can be one of the site, in the language of whoever gets the link. */
export const signInLink = Effect.fnUntraced(function* ({ language }: Pick<AccountRow, "language">) {
  const { pages, languages } = (yield* Call).release.definition;
  const page = new URL(pages.signIn ?? signInPage, (yield* Site).address);
  return language === null
    ? page.href
    : (yield* inLanguage(page, pickLanguage(language, languages))).href;
});

const textOf = (text: string | undefined) => text?.trim() || undefined;

/** Tells somebody that they have an account, and says when it did, in their language or else the first of the site. */
export const emailInvitation = Effect.fnUntraced(function* (
  { id, email: to, language }: AccountRow,
  { from, subject, text }: Inviting,
) {
  const { definition } = (yield* Call).release;
  const { name: site } = definition;
  const { signInWith } = yield* accountSettings;
  yield* (yield* Email).tell(
    invitationEmail,
    {
      site,
      from: textOf(from) ?? site,
      to,
      link: yield* signInLink({ language }),
      withCode: signInWith.includes("email"),
      instead: { subject: textOf(subject), opening: textOf(text) },
    },
    // The link only leads to the sign-in page.
    { to, reader: chooseLanguage(language ?? "", definition), secret: false },
  );
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`UPDATE accounts SET invited_at = ${now} WHERE id = ${id}`;
  return now;
});
