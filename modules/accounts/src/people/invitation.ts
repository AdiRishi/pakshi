import { chooseLanguage } from "@repo/definition/texts";
import { Email } from "@repo/email";
import { Call, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { signInPath } from "../pages/sign-in.ts";
import { forVisitors } from "../texts/index.ts";
import { accountSettings } from "./rows.ts";

/** Tells somebody that they have an account, in the main language of the site. */
export const emailInvitation = Effect.fnUntraced(function* (email: string) {
  const { definition } = (yield* Call).release;
  const { name: site, pages } = definition;
  const { signInWith } = yield* accountSettings;
  const link = new URL(pages.signIn ?? signInPath, (yield* Site).address).href;
  const say = forVisitors.in(chooseLanguage("", definition));
  const how = say(signInWith.includes("email") ? "mail.byCode" : "mail.byGoogle", { email });
  yield* (yield* Email).send({
    to: email,
    // The link only leads to the sign-in page.
    secret: false,
    subject: say("mail.invited", { site }),
    text: say("mail.invitedText", { site, link, how }),
  });
});
