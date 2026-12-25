import { staffRefusal, type Staff, type TextLanguage } from "@repo/runtime";
import type { StaffNeeds } from "@repo/runtime/contract";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import { areasOf, type Role } from "../../contract/roles.ts";
import { Browser, Browsers } from "../browser/browser.ts";

/** The member of staff who asks, as the database knows them at this moment. */
export class Member extends Context.Service<
  Member,
  {
    readonly id: string;
    readonly name: string;
    readonly email: string;
    readonly role: Role;
    readonly getsEmails: boolean;
    /** `null` until they have chosen one, and Studio then follows their browser. */
    readonly language: TextLanguage | null;
    readonly hasAuthenticator: boolean;
    /** They signed in with a code, and not only with a password. */
    readonly passedSecondStep: boolean;
    /** Names the session that this browser is signed in with. */
    readonly session: string;
  }
>()("@repo/staff/Member") {}

/** Who is signed in with this browser, or `null`. It asks the database every time. */
export const readMember = Effect.gen(function* () {
  const { ask } = yield* Browser;
  const found = yield* ask((api, headers) => api.getSession({ headers, returnHeaders: true })).pipe(
    // Somebody ended the session at the same moment.
    Effect.catchTag("AuthRefused", () => Effect.succeed(null)),
  );
  if (!found) return null;
  const { user, session } = found;
  return Member.of({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    getsEmails: user.getsEmails,
    language: user.language ?? null,
    hasAuthenticator: user.twoFactorEnabled ?? false,
    passedSecondStep: session.secondStep,
    session: session.token,
  });
});

/** Refuses a call that this member may not make. */
export const checkAccess = (
  { role, hasAuthenticator, passedSecondStep }: Member["Service"],
  { area, secondStep }: StaffNeeds,
) => {
  if (area !== "own" && !areasOf[role].includes(area))
    return staffRefusal("not_allowed", {
      en: "Your role doesn't include this. An owner of the site can change it.",
      fr: "Votre rôle ne le permet pas. Un propriétaire du site peut le changer.",
    });
  if (secondStep && !passedSecondStep)
    return staffRefusal(
      "second_step",
      hasAuthenticator
        ? {
            en: "Sign in again with a code from your authenticator app.",
            fr: "Reconnectez-vous avec un code de votre application d'authentification.",
          }
        : {
            en: "Connect an authenticator app in your settings first.",
            fr: "Reliez d'abord une application d'authentification dans vos réglages.",
          },
    );
  return Effect.void;
};

/** The same person, as the other modules know them. */
export const staffOf = (
  { id, name, email, role }: Member["Service"],
  language: TextLanguage,
): Staff => ({
  id,
  name,
  email,
  areas: areasOf[role],
  language,
});

/** Who is signed in, for a request that isn't a call, such as one for a photo. */
export const readStaff = Effect.fnUntraced(function* (request: Request) {
  const browser = (yield* Browsers).open(request);
  const member = yield* readMember.pipe(Effect.provideService(Browser, browser));
  return member && staffOf(member, browser.language);
});
