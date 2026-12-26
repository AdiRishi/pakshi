import { newSecret } from "@repo/definition/values";
import { Email, isAddress } from "@repo/email";
import type { InputOf } from "@repo/module/contract";
import {
  asksForCode,
  Call,
  checkSecondStep,
  Database,
  forEachStudioLanguage,
  hash,
  readerFor,
  staffRefusal,
} from "@repo/module/runtime";
import { hashPassword } from "better-auth/crypto";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Browser } from "../browser/browser.ts";
import { rememberBrowser } from "../browser/known-browser.ts";
import type { signIn, team } from "../contract/index.ts";
import { ownerRole } from "../contract/role.ts";
import { cleanName } from "../own/name.ts";
import { invitationLasts, linkIsOver, linkTo } from "../sign-in/links.ts";
import { findMember } from "../sign-in/new-password.ts";
import { checkNewPassword } from "../sign-in/password.ts";
import { forStaff } from "../texts/staff/index.ts";
import { nameRole, readRoles } from "./roles.ts";
import { checkRole, signedInStaff } from "./team.ts";

interface NewInvitation {
  readonly email: string;
  readonly role: string;
  /** `null` for the command line. */
  readonly invitedBy: string | null;
}

/** Makes the link. An earlier invitation of the same person stops working. */
export const addInvitation = Effect.fnUntraced(function* (invitation: NewInvitation) {
  const { email, role, invitedBy } = invitation;
  const { sql } = yield* Database;
  const token = newSecret();
  const tokenHash = yield* hash(token);
  const expiresAt = (yield* Clock.currentTimeMillis) + invitationLasts;
  // A colleague can take the owner's role away while this runs, and then it must do nothing.
  yield* sql`INSERT INTO staff_invitations (id, token_hash, email, role, invited_by, expires_at)
    SELECT ${crypto.randomUUID()}, ${tokenHash}, ${email}, ${role}, ${invitedBy}, ${expiresAt}
    WHERE ${invitedBy} IS NULL
      OR EXISTS (SELECT 1 FROM staff_users WHERE id = ${invitedBy} AND role = ${ownerRole})
    ON CONFLICT (email) DO UPDATE SET id = excluded.id, token_hash = excluded.token_hash,
      role = excluded.role, invited_by = excluded.invited_by, expires_at = excluded.expires_at`;
  return { url: yield* linkTo("invitation", token), expiresAt };
});

/** The address as Pakshi keeps it. */
export const cleanAddress = (text: string) => {
  const email = text.trim().toLowerCase();
  return isAddress(email)
    ? Effect.succeed(email)
    : staffRefusal("invalid", forStaff.said("member.noAddress"), { fields: ["email"] });
};

export const invite = Effect.fnUntraced(function* (input: InputOf<typeof team, "invite">) {
  const inviter = yield* signedInStaff;
  const { definition } = (yield* Call).release;
  // Somebody at an owner's open computer could let themselves in for good.
  if (input.role === ownerRole && asksForCode("staff.invite_owner"))
    yield* checkSecondStep(inviter);
  yield* checkRole(input.role);
  const email = yield* cleanAddress(input.email);
  if (yield* findMember(email))
    return yield* staffRefusal("duplicate", forStaff.said("member.already"), { fields: ["email"] });
  const link = yield* addInvitation({ email, role: input.role, invitedBy: inviter.id });
  const emailed = definition.email !== undefined;
  if (emailed)
    yield* (yield* Email).sendToStaff({
      to: email,
      texts: yield* forEachStudioLanguage((reader) => {
        const say = forStaff.in(reader);
        const about = { name: inviter.name, site: definition.name, link: link.url };
        return { subject: say("mail.invited", about), text: say("mail.invitedText", about) };
      }),
      // Colleagues mostly speak the same one.
      otherwise: inviter.language,
      secret: { until: link.expiresAt },
    });
  return { ...link, emailed };
});

export const cancelInvitation = Effect.fnUntraced(function* ({
  id,
}: InputOf<typeof team, "cancel_invitation">) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM staff_invitations WHERE id = ${id}`;
});

const findInvitation = SqlSchema.findOneOption({
  Request: Schema.Struct({ tokenHash: Schema.String, now: Schema.Int }),
  Result: Schema.Struct({ email: Schema.String, role: Schema.String }),
  execute: ({ tokenHash, now }) =>
    Effect.flatMap(
      Database,
      ({ sql }) => sql`SELECT email, role FROM staff_invitations
        WHERE token_hash = ${tokenHash} AND expires_at > ${now}`,
    ),
});

const openInvitation = Effect.fnUntraced(function* (token: string) {
  const tokenHash = yield* hash(token);
  const now = yield* Clock.currentTimeMillis;
  const found = yield* findInvitation({ tokenHash, now });
  if (Option.isNone(found)) return yield* linkIsOver();
  return found.value;
});

export const readInvitation = Effect.fnUntraced(function* ({
  token,
}: InputOf<typeof signIn, "read_invitation">) {
  const { email, role } = yield* openInvitation(token);
  const reader = yield* readerFor((yield* Browser).language);
  return { email, role: nameRole(yield* readRoles, role, reader) };
});

/** Makes the account, uses the link up and signs in. */
export const acceptInvitation = Effect.fnUntraced(function* (
  input: InputOf<typeof signIn, "accept_invitation">,
) {
  const { sql, batch, guard } = yield* Database;
  const { ask, language } = yield* Browser;
  const name = yield* cleanName(input.name);
  yield* checkNewPassword(input.password);
  // Before the slow hash, so that a link that is over costs nothing.
  yield* openInvitation(input.token);
  const tokenHash = yield* hash(input.token);
  const password = yield* Effect.promise(() => hashPassword(input.password));
  const millis = yield* Clock.currentTimeMillis;
  const now = new Date(millis).toISOString();
  const id = crypto.randomUUID();
  yield* batch([
    guard(
      "staff_invitation",
      sql`SELECT 1 WHERE NOT EXISTS (
        SELECT 1 FROM staff_invitations WHERE token_hash = ${tokenHash} AND expires_at > ${millis})`,
    ),
    // The link came to this address, or an owner gave it to the person by hand.
    sql`INSERT INTO staff_users
        (id, name, email, emailVerified, createdAt, updatedAt, role, getsEmails, language,
          twoFactorEnabled)
      SELECT ${id}, ${name}, email, 1, ${now}, ${now}, role, ${input.getsEmails ? 1 : 0},
        ${language}, 0
      FROM staff_invitations WHERE token_hash = ${tokenHash}`,
    sql`INSERT INTO staff_accounts
        (id, accountId, providerId, userId, password, createdAt, updatedAt)
      VALUES (${crypto.randomUUID()}, ${id}, 'credential', ${id}, ${password}, ${now}, ${now})`,
    sql`DELETE FROM staff_invitations WHERE token_hash = ${tokenHash}`,
  ]).pipe(Effect.catchTag("RuleBroken", linkIsOver));
  yield* ask((api, headers) =>
    api.openSession({ body: { userId: id }, headers, returnHeaders: true }),
  ).pipe(Effect.orDie);
  yield* rememberBrowser(id);
});
