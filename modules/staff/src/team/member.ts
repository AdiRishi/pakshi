import type { Permission } from "@repo/definition";
import { onlyRefusals, type Staff, type TextLanguage } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import { Browser, Browsers } from "../browser/browser.ts";
import { nameRole, permissionsOfRole, readRoles } from "./roles.ts";

/** The member of staff who asks, as the database knows them at this moment. */
export class Member extends Context.Service<
  Member,
  {
    readonly id: string;
    readonly name: string;
    readonly email: string;
    readonly role: { readonly id: string; readonly label: string };
    readonly permissions: readonly Permission[];
    readonly getsEmails: boolean;
    /** `null` until they have chosen one, and Studio then follows their browser. */
    readonly language: TextLanguage | null;
    readonly hasAuthenticator: boolean;
    /** They develop the site on their own computer, where nobody has to prove anything. */
    readonly isDeveloper: boolean;
    /** Names the session that this browser is signed in with. */
    readonly session: string;
  }
>()("@repo/staff/Member") {}

/** Who is signed in with this browser, or `null`. It asks the database every time. */
export const readMember = Effect.gen(function* () {
  const { ask, language } = yield* Browser;
  const found = yield* ask((api, headers) => api.getSession({ headers, returnHeaders: true })).pipe(
    // Somebody ended the session at the same moment.
    Effect.catchTag("AuthRefused", () => Effect.succeed(null)),
  );
  if (!found) return null;
  const { user, session } = found;
  const roles = yield* readRoles;
  return Member.of({
    id: user.id,
    name: user.name,
    email: user.email,
    role: nameRole(roles, user.role, language),
    permissions: yield* permissionsOfRole(roles, user.role),
    getsEmails: user.getsEmails,
    language: user.language ?? null,
    hasAuthenticator: user.twoFactorEnabled ?? false,
    isDeveloper: session.forDeveloper,
    session: session.token,
  });
}).pipe(onlyRefusals);

/** The same person, as the other modules know them. */
export const staffOf = (
  { id, name, email, permissions, hasAuthenticator, isDeveloper }: Member["Service"],
  language: TextLanguage,
  sentCode = false,
): Staff => ({
  id,
  name,
  email,
  permissions,
  hasAuthenticator,
  passedSecondStep: sentCode || isDeveloper,
  language,
});

/** Who is signed in, for a request that isn't a call, such as one for a photo. */
export const readStaff = Effect.fnUntraced(function* (request: Request) {
  const browser = (yield* Browsers).open(request);
  const member = yield* readMember.pipe(Effect.provideService(Browser, browser));
  return member && staffOf(member, browser.language);
});
