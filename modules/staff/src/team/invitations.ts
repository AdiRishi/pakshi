import { newSecret } from "@repo/definition/values";
import { Email, isAddress } from "@repo/email";
import { Call, Database, hash, staffRefusal } from "@repo/module/runtime";
import { hashPassword } from "better-auth/crypto";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Browser } from "../browser/browser.ts";
import { rememberBrowser } from "../browser/known-browser.ts";
import { Role } from "../contract/roles.ts";
import { cleanName } from "../own/name.ts";
import { invitationLasts, linkIsOver, linkTo } from "../sign-in/links.ts";
import { checkNewPassword } from "../sign-in/password.ts";
import { Member } from "./member.ts";

interface NewInvitation {
  readonly origin: string;
  readonly email: string;
  readonly role: Role;
  /** `null` for the command line. */
  readonly invitedBy: string | null;
}

/** Makes the link. An earlier invitation of the same person stops working. */
export const addInvitation = Effect.fnUntraced(function* (invitation: NewInvitation) {
  const { origin, email, role, invitedBy } = invitation;
  const { sql } = yield* Database;
  const token = newSecret();
  const tokenHash = yield* hash(token);
  const expiresAt = (yield* Clock.currentTimeMillis) + invitationLasts;
  // A colleague can take the owner's role away while this runs, and then it must do nothing.
  yield* sql`INSERT INTO staff_invitations (id, token_hash, email, role, invited_by, expires_at)
    SELECT ${crypto.randomUUID()}, ${tokenHash}, ${email}, ${role}, ${invitedBy}, ${expiresAt}
    WHERE ${invitedBy} IS NULL
      OR EXISTS (SELECT 1 FROM staff_users WHERE id = ${invitedBy} AND role = 'owner')
    ON CONFLICT (email) DO UPDATE SET id = excluded.id, token_hash = excluded.token_hash,
      role = excluded.role, invited_by = excluded.invited_by, expires_at = excluded.expires_at`;
  return { url: linkTo(origin, "invitation", token), expiresAt };
});

/** The address as Pakshi keeps it. */
export const cleanAddress = (text: string) => {
  const email = text.trim().toLowerCase();
  return isAddress(email)
    ? Effect.succeed(email)
    : staffRefusal(
        "invalid",
        { en: "This isn't an email address.", fr: "Ce n'est pas une adresse e-mail." },
        { fields: ["email"] },
      );
};

export const invite = Effect.fn("staff.invite")(function* (input: {
  readonly email: string;
  readonly role: Role;
}) {
  const { sql } = yield* Database;
  const { definition } = (yield* Call).release;
  const { origin, language } = yield* Browser;
  const inviter = yield* Member;
  const email = yield* cleanAddress(input.email);
  const [member] = yield* sql`SELECT id FROM staff_users WHERE email = ${email}`.pipe(Effect.orDie);
  if (member)
    return yield* staffRefusal(
      "duplicate",
      {
        en: "This person is on the team already.",
        fr: "Cette personne fait déjà partie de l'équipe.",
      },
      { fields: ["email"] },
    );
  const link = yield* addInvitation({
    origin,
    email,
    role: input.role,
    invitedBy: inviter.id,
  }).pipe(Effect.orDie);
  const emailed = definition.email !== undefined;
  if (emailed)
    yield* (yield* Email).sendToStaff({
      to: email,
      texts: {
        en: {
          subject: `${inviter.name} invited you to ${definition.name}`,
          text: `${inviter.name} invited you to work on the website of ${definition.name}. Open this link to choose a password:\n\n${link.url}\n\nIt works once, for seven days. If you didn't expect this email, you can ignore it.`,
        },
        fr: {
          subject: `${inviter.name} vous invite chez ${definition.name}`,
          text: `${inviter.name} vous invite à travailler sur le site de ${definition.name}. Ouvrez ce lien pour choisir un mot de passe :\n\n${link.url}\n\nIl marche une seule fois, pendant sept jours. Si vous n'attendiez pas cet e-mail, vous pouvez l'ignorer.`,
        },
      },
      // Colleagues mostly speak the same one.
      otherwise: language,
      secret: { until: link.expiresAt },
    });
  return { ...link, emailed };
});

export const cancelInvitation = Effect.fn("staff.cancel_invitation")(function* ({
  id,
}: {
  readonly id: string;
}) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM staff_invitations WHERE id = ${id}`.pipe(Effect.orDie);
  return null;
});

const findInvitation = SqlSchema.findOneOption({
  Request: Schema.Struct({ tokenHash: Schema.String, now: Schema.Int }),
  Result: Schema.Struct({ email: Schema.String, role: Role }),
  execute: ({ tokenHash, now }) =>
    Effect.flatMap(
      Database,
      ({ sql }) => sql`SELECT email, role FROM staff_invitations
        WHERE token_hash = ${tokenHash} AND expires_at > ${now}`,
    ),
});

export const readInvitation = Effect.fnUntraced(function* ({ token }: { readonly token: string }) {
  const tokenHash = yield* hash(token);
  const now = yield* Clock.currentTimeMillis;
  const found = yield* findInvitation({ tokenHash, now }).pipe(Effect.orDie);
  if (Option.isNone(found)) return yield* linkIsOver();
  return found.value;
});

/** Makes the account, uses the link up and signs in. */
export const acceptInvitation = Effect.fn("sign_in.accept_invitation")(function* (input: {
  readonly token: string;
  readonly name: string;
  readonly password: string;
  readonly getsEmails: boolean;
}) {
  const { sql, batch, guard } = yield* Database;
  const { ask, language } = yield* Browser;
  const name = yield* cleanName(input.name);
  yield* checkNewPassword(input.password);
  // Before the slow hash, so that a link that is over costs nothing.
  yield* readInvitation(input);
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
  ]).pipe(Effect.catchTags({ RuleBroken: linkIsOver, SqlError: Effect.die }));
  yield* ask((api, headers) =>
    api.openSession({ body: { userId: id }, headers, returnHeaders: true }),
  ).pipe(Effect.orDie);
  yield* rememberBrowser(id);
  return null;
});
