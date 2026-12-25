import { Refusal, type Staff } from "@repo/runtime";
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
    return new Refusal({
      code: "not_allowed",
      message: "Your role doesn't include this. An owner of the site can change it.",
    });
  if (secondStep && !passedSecondStep)
    return new Refusal({
      code: "second_step",
      message: hasAuthenticator
        ? "Sign in again with a code from your authenticator app."
        : "Connect an authenticator app in your settings first.",
    });
  return Effect.void;
};

/** The same person, as the other modules know them. */
export const staffOf = ({ id, name, email, role }: Member["Service"]): Staff => ({
  id,
  name,
  email,
  areas: areasOf[role],
});

/** Who is signed in, for a request that isn't a call, such as one for a photo. */
export const readStaff = Effect.fnUntraced(function* (request: Request) {
  const browser = (yield* Browsers).open(request);
  const member = yield* readMember.pipe(Effect.provideService(Browser, browser));
  return member && staffOf(member);
});
