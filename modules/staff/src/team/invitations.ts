import { write } from "@repo/definition/texts";
import { isEmailAddress, newSecret } from "@repo/definition/values";
import { Email } from "@repo/email";
import type { InputOf } from "@repo/module/contract";
import {
  asksForCode,
  Call,
  checkSecondStep,
  Database,
  hash,
  lineFor,
  type Staff,
  readerFor,
  staffRefusal,
  Studio,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Browser } from "../browser/browser.ts";
import { rememberBrowser } from "../browser/known-browser.ts";
import type { signIn, team } from "../contract/index.ts";
import { ownerRole } from "../contract/role.ts";
import { colleagueEmail } from "../emails.ts";
import { cleanName } from "../own/name.ts";
import { invitationLasts, linkIsOver, linkTo } from "../sign-in/links.ts";
import { findMember } from "../sign-in/new-password.ts";
import { checkNewPassword, newHash } from "../sign-in/password.ts";
import { forStaff } from "../texts/staff/index.ts";
import {
  checkReplacement,
  currentRevision,
  insertAssignments,
  pendingReplacement,
  Replacement,
  stale,
} from "./assignments.ts";
import { readRoles } from "./roles.ts";
import { checkRole, removeMember, signedInOwner, signedInStaff } from "./team.ts";
import { replacementThing } from "./things.ts";

interface NewInvitation {
  readonly email: string;
  readonly role: string;
  readonly invitedBy: string | null;
  readonly replacement?: typeof Replacement.Type;
  readonly setup?: { readonly ownership: number; readonly studio: string };
}

/** Makes the link. An earlier invitation of the same person stops working. */
export const addInvitation = Effect.fnUntraced(function* (invitation: NewInvitation) {
  const { email, role, invitedBy, setup, replacement } = invitation;
  const { sql } = yield* Database;
  const id = crypto.randomUUID();
  const token = newSecret();
  const tokenHash = yield* hash(token);
  const now = yield* Clock.currentTimeMillis;
  const expiresAt = now + invitationLasts;
  // A colleague can take the owner's role away while this runs, and then it must do nothing.
  const [sent] =
    yield* sql`INSERT INTO staff_invitations (id, token_hash, email, role, invited_by, setup_ownership, setup_studio,
      expires_at, replacement)
    SELECT ${id}, ${tokenHash}, ${email}, ${role}, ${invitedBy},
      ${setup?.ownership ?? null}, ${setup?.studio ?? null}, ${expiresAt}, ${replacement ? JSON.stringify(replacement) : null}
    WHERE ${invitedBy} IS NULL
      OR EXISTS (SELECT 1 FROM staff_users WHERE id = ${invitedBy} AND role = ${ownerRole})
    ON CONFLICT (email) DO UPDATE SET id = excluded.id, token_hash = excluded.token_hash,
      role = excluded.role, invited_by = excluded.invited_by,
      setup_ownership = excluded.setup_ownership, setup_studio = excluded.setup_studio,
      expires_at = excluded.expires_at, replacement = excluded.replacement
    WHERE staff_invitations.expires_at <= ${now}
      OR (staff_invitations.replacement IS NULL AND excluded.replacement IS NULL)
    RETURNING id`;
  if (!sent) return yield* staffRefusal("condition", forStaff.said("member.reviewInvitation"));
  return { id, url: yield* linkTo("invitation", token), expiresAt };
});

/** Better Auth lets nobody with another address sign in with a password. */
const canHavePassword = (email: string) => /^[\w'+.-]*[\w+-]@.+\.[a-z]+$/u.test(email);

/** The address as Pakshi keeps it. */
export const cleanAddress = (text: string) => {
  const email = text.trim().toLowerCase();
  return isEmailAddress(email) && canHavePassword(email)
    ? Effect.succeed(email)
    : staffRefusal("invalid", forStaff.said("member.noAddress"), { fields: ["email"] });
};

export const previewStudio = Effect.fnUntraced(function* (text: string) {
  const email = yield* cleanAddress(text);
  if (yield* findMember(email)) return { url: (yield* Studio).linkTo("/") };
  const { url } = yield* addInvitation({ email, role: ownerRole, invitedBy: null });
  return { url };
}, transaction);

const sendInvitation = Effect.fnUntraced(function* (
  inviter: Staff,
  email: string,
  role: string,
  replacement?: typeof Replacement.Type,
) {
  const { definition } = (yield* Call).release;
  const link = yield* addInvitation({
    email,
    role,
    invitedBy: inviter.id,
    ...(replacement && { replacement }),
  });
  if (replacement) {
    const thing = replacementThing(link.id, email, role, replacement);
    const { statement } = yield* lineFor({
      operation: "staff.replace",
      did: "staff.staff.did.staff.replace",
      before: { ...thing, fields: {} },
      thing,
    });
    yield* statement;
  }
  const emailed = definition.email !== undefined;
  if (emailed)
    yield* (yield* Email).tellStaff(
      colleagueEmail,
      () => ({ name: inviter.name, site: definition.name, link: link.url }),
      // Colleagues mostly speak the same one.
      { to: email, otherwise: inviter.language, secret: { until: link.expiresAt } },
    );
  return { url: link.url, expiresAt: link.expiresAt, emailed };
});

const recipient = Effect.fnUntraced(function* (
  { email: text, role }: InputOf<typeof team, "invite">,
  previous?: string,
) {
  yield* checkRole(role);
  const email = yield* cleanAddress(text);
  const member = yield* findMember(email);
  if (member && member.id !== previous)
    return yield* staffRefusal("duplicate", forStaff.said("member.already"), { fields: ["email"] });
  return email;
});

export const invite = Effect.fnUntraced(function* (input: InputOf<typeof team, "invite">) {
  const inviter = yield* signedInStaff;
  // Somebody at an owner's open computer could let themselves in for good.
  if (input.role === ownerRole && asksForCode("staff.invite_owner"))
    yield* checkSecondStep(inviter);
  return yield* sendInvitation(inviter, yield* recipient(input), input.role);
});

export const replace = Effect.fnUntraced(function* (input: InputOf<typeof team, "replace">) {
  const inviter = yield* signedInOwner;
  const { source, role, assignments } = input;
  const { sql } = yield* Database;
  const email = yield* recipient(input, source.kind === "member" ? source.id : undefined);
  yield* checkReplacement(input);
  let previous: string;
  if (source.kind === "member") {
    if (source.id === inviter.id)
      return yield* staffRefusal("not_allowed", forStaff.said("member.replaceSelf"));
    const [member] = yield* sql`SELECT 1 FROM staff_users WHERE id = ${source.id}
      AND email = ${source.email} AND role = ${source.role}`;
    if (!member) return yield* stale();
    // Removal also cancels the invitations this member sent.
    const [conflict] = yield* sql`SELECT 1 FROM staff_invitations WHERE email = ${email}
      AND expires_at > ${yield* Clock.currentTimeMillis}`;
    if (conflict)
      return yield* staffRefusal("duplicate", forStaff.said("member.reviewInvitation"), {
        fields: ["email"],
      });
    previous = source.id;
    yield* removeMember(previous);
  } else {
    previous = (yield* pendingReplacement(source.id)).previous;
    yield* cancelInvitation(source);
  }
  return yield* sendInvitation(inviter, email, role, {
    previous,
    assignments,
    revision: yield* currentRevision,
  });
});

export const cancelInvitation = Effect.fnUntraced(function* ({
  id,
}: InputOf<typeof team, "cancel_invitation">) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM staff_invitations WHERE id = ${id}`;
});

const findInvitation = SqlSchema.findOneOption({
  Request: Schema.Struct({ tokenHash: Schema.String, now: Schema.Int, studio: Schema.String }),
  Result: Schema.Struct({
    email: Schema.String,
    role: Schema.String,
    first: Schema.BooleanFromBit,
    id: Schema.String,
    replacement: Schema.NullOr(Replacement),
    /** The address of whoever sent it, if anybody did. */
    sender: Schema.NullOr(Schema.String),
  }),
  execute: ({ tokenHash, now, studio }) =>
    Effect.flatMap(
      Database,
      ({ sql }) => sql`SELECT id, email, role, replacement,
          setup_ownership IS NOT NULL AS first,
          (SELECT u.email FROM staff_users u WHERE u.id = invited_by) AS sender
        FROM staff_invitations
        WHERE token_hash = ${tokenHash} AND expires_at > ${now}
          AND (replacement IS NULL OR EXISTS
            (SELECT 1 FROM staff_users WHERE id = invited_by AND role = ${ownerRole}))
          AND (setup_ownership IS NULL OR (setup_studio = ${studio}
            AND setup_ownership = (SELECT ownership FROM staff_setup WHERE initialized_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM staff_users)))`,
    ),
});

export const openInvitation = Effect.fnUntraced(function* (token: string) {
  const tokenHash = yield* hash(token);
  const now = yield* Clock.currentTimeMillis;
  const found = yield* findInvitation({ tokenHash, now, studio: (yield* Studio).linkTo("/") });
  if (Option.isNone(found)) return yield* linkIsOver();
  const role = (yield* readRoles).get(found.value.role);
  if (!role) return yield* staffRefusal("condition", forStaff.said("role.invitationUnavailable"));
  if (found.value.replacement)
    yield* checkReplacement(found.value.replacement).pipe(
      Effect.catchTag("Refusal", ({ code }) =>
        staffRefusal(code, forStaff.said("assignments.newInvitation")),
      ),
    );
  return { ...found.value, role };
});

export const readInvitation = Effect.fnUntraced(function* ({
  token,
}: InputOf<typeof signIn, "read_invitation">) {
  const { email, role, first } = yield* openInvitation(token);
  const reader = yield* readerFor((yield* Browser).language);
  return {
    email,
    role: { id: role.id, label: write(role.label, reader) },
    setup: first ? { sendsEmails: (yield* Call).release.definition.email !== undefined } : null,
  };
});

/** Makes the account, uses the link up and signs in. */
export const acceptInvitation = Effect.fnUntraced(function* (
  input: InputOf<typeof signIn, "accept_invitation">,
) {
  const { sql } = yield* Database;
  const { ask, language } = yield* Browser;
  const name = yield* cleanName(input.name);
  yield* checkNewPassword(input.password);
  const password = yield* newHash;
  const now = new Date(yield* Clock.currentTimeMillis).toISOString();
  const id = crypto.randomUUID();
  const join = Effect.gen(function* () {
    const {
      email,
      role,
      sender,
      first,
      id: invitation,
      replacement,
    } = yield* openInvitation(input.token);
    if (first)
      yield* sql`UPDATE staff_setup SET initialized_at = ${yield* Clock.currentTimeMillis}`;
    // The link came to this address, or an owner gave it to the person by hand.
    yield* sql`INSERT INTO staff_users
        (id, name, email, emailVerified, createdAt, updatedAt, role, getsEmails, language,
          twoFactorEnabled, broughtBy)
      VALUES (${id}, ${name}, ${email}, 1, ${now}, ${now}, ${role.id}, ${input.getsEmails ? 1 : 0},
        ${language}, 0, ${sender})`;
    yield* sql`INSERT INTO staff_accounts
        (id, accountId, providerId, userId, password, createdAt, updatedAt)
      VALUES (${crypto.randomUUID()}, ${id}, 'credential', ${id}, ${password}, ${now}, ${now})`;
    if (replacement) {
      yield* insertAssignments(id, replacement.assignments);
      const thing = replacementThing(invitation, email, role.id, replacement);
      const { statement } = yield* lineFor({
        operation: "sign_in.accept_invitation",
        did: "staff.staff.did.sign_in.accept_invitation",
        before: { ...thing, fields: {} },
        thing: { ...thing, id, name },
      });
      yield* statement;
    }
    yield* sql`DELETE FROM staff_invitations WHERE id = ${invitation}`;
  });
  yield* transaction(join);
  yield* ask((api, headers) =>
    api.openSession({ body: { userId: id }, headers, returnHeaders: true }),
  ).pipe(Effect.orDie);
  yield* rememberBrowser(id);
});
