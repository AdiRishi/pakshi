import type { Permission } from "@repo/definition";
import {
  onlyRefusals,
  readerFor,
  type Staff,
  staffRefusal,
  type TextLanguage,
} from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import { Browser, Browsers } from "../browser/browser.ts";
import { forStaff } from "../texts/staff/index.ts";
import { isAppRequired } from "./app-required.ts";
import { nameRole, permissionsOfRole, readRoles } from "./roles.ts";

/** The member of staff who asks, as the database knows them at this moment. */
export class Member extends Context.Service<
  Member,
  {
    readonly id: string;
    /** Where they are signed in. */
    readonly session: string;
    readonly name: string;
    readonly email: string;
    readonly role: { readonly id: string; readonly label: string };
    readonly permissions: readonly Permission[];
    readonly getsEmails: boolean;
    /** `null` until they have chosen one, and Studio then follows their browser. */
    readonly language: TextLanguage | null;
    readonly hasAuthenticator: boolean;
    /** The team has to use an authenticator app, and they have none yet. */
    readonly mustConnect: boolean;
    /** They develop the site on their own computer, where nobody has to prove anything. */
    readonly isDeveloper: boolean;
    /** They see Studio as somebody with `role` does, and can change nothing. */
    readonly isLooking: boolean;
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
  const hasAuthenticator = user.twoFactorEnabled ?? false;
  const isSafe = hasAuthenticator || session.forDeveloper;
  return Member.of({
    id: user.id,
    session: session.id,
    name: user.name,
    email: user.email,
    role: nameRole(roles, user.role, yield* readerFor(language)),
    permissions: yield* permissionsOfRole(roles, user.role),
    getsEmails: user.getsEmails,
    language: user.language ?? null,
    hasAuthenticator,
    mustConnect: !isSafe && (yield* isAppRequired),
    isDeveloper: session.forDeveloper,
    isLooking: false,
  });
}).pipe(onlyRefusals);

/** The same person with the rights of another role, for an owner who wants to know what it sees. */
export const lookAs = Effect.fnUntraced(function* (member: Member["Service"], id: string) {
  if (!member.permissions.includes("staff.edit"))
    return yield* staffRefusal("not_allowed", forStaff.said("looking.notAllowed"));
  const roles = yield* readRoles;
  // Studio asks again who they are after this code, and then goes back to their own role.
  if (!roles.has(id)) return yield* staffRefusal("not_allowed", forStaff.said("role.gone"));
  return Member.of({
    ...member,
    role: nameRole(roles, id, yield* readerFor((yield* Browser).language)),
    permissions: yield* permissionsOfRole(roles, id),
    isLooking: true,
  });
}, onlyRefusals);

/** The same person, as the other modules know them. */
export const staffOf = (
  { id, name, email, role, permissions, hasAuthenticator, isDeveloper }: Member["Service"],
  language: TextLanguage,
  sentCode = false,
): Staff => ({
  id,
  name,
  email,
  role: role.id,
  permissions,
  hasAuthenticator,
  passedSecondStep: sentCode || isDeveloper,
  language,
});

/** Who is signed in, for a request that isn't a call, such as one for a photo. */
export const readStaff = Effect.fnUntraced(function* (request: Request) {
  const browser = (yield* Browsers).open(request);
  const member = yield* readMember.pipe(Effect.provideService(Browser, browser));
  return member && !member.mustConnect ? staffOf(member, browser.language) : null;
});
