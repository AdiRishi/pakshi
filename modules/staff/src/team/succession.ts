import type { Succession, SuccessionResult } from "@repo/definition/deployment-api";
import { newSecret } from "@repo/definition/values";
import {
  Database,
  hash,
  lineFor,
  onlyRefusals,
  Refusal,
  rowsOf,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ownerRole } from "../contract/role.ts";
import { codeLasts } from "../sign-in/codes.ts";
import { linkTo } from "../sign-in/links.ts";
import { findMember } from "../sign-in/new-password.ts";
import { endAccess } from "../sign-in/password.ts";
import { cleanAddress } from "./invitations.ts";
import { accessChanged } from "./roles.ts";
import { removeMember, signedInOwner } from "./team.ts";
import { memberThing } from "./things.ts";

const claim = rowsOf(
  Schema.Struct({
    id: Schema.String,
    member: Schema.String,
    existing: Schema.BooleanFromBit,
    email: Schema.String,
    displaced: Schema.NullOr(Schema.String),
    frozen: Schema.BooleanFromBit,
    current: Schema.BooleanFromBit,
  }),
);
const invitations = rowsOf(
  Schema.Struct({ id: Schema.String, expiresAt: Schema.Int, accepted: Schema.BooleanFromBit }),
);
const contacts = rowsOf(Schema.Struct({ email: Schema.String }));
const receipts = rowsOf(Schema.Struct({ member: Schema.String, at: Schema.Int }));

export const refused = (message: string) => new Refusal({ code: "condition", message });
export const stale = () => refused("This request has changed. Review Studio ownership again.");

const currentClaim = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [found] =
    yield* claim(sql`SELECT id, member, existing, email, displaced, objection IS NOT NULL AS frozen,
    revision = access_revision AND c.ownership = staff_setup.ownership AS current
    FROM staff_succession c, staff_setup`);
  return found;
});

const freeze = Effect.fnUntraced(function* (id: string, by: string) {
  const { sql } = yield* Database;
  const [found] = yield* sql`UPDATE staff_succession SET objection = coalesce(objection,${by})
    WHERE id = ${id} RETURNING id`;
  if (!found) return yield* stale();
  yield* sql`DELETE FROM staff_successors WHERE claim = ${id}`;
});

export const objectToSuccession = Effect.fnUntraced(function* ({ id }: { readonly id: string }) {
  yield* freeze(id, (yield* signedInOwner).id);
}, transaction);

type Request = typeof Succession.Type;
type Claim = NonNullable<Effect.Success<typeof currentClaim>>;

/** Who would take over from whom, if nobody on the staff stands in the way. */
export const readCandidate = Effect.fnUntraced(function* (
  request: Pick<Extract<Request["decision"], { kind: "request" }>, "email" | "displaced">,
) {
  const { sql } = yield* Database;
  const email = yield* cleanAddress(request.email);
  const displaced = request.displaced === null ? null : yield* cleanAddress(request.displaced);
  const [owner] = yield* rowsOf(Schema.Struct({ id: Schema.String }))(sql`SELECT id FROM staff_users
    WHERE role = ${ownerRole} AND (${displaced} IS NULL OR email = ${displaced}) LIMIT 1`);
  if (Boolean(displaced) !== Boolean(owner))
    return yield* refused(
      "Name the Studio owner to replace. Leave it blank only if no owner remains.",
    );
  const member = yield* findMember(email);
  const [conflict] =
    yield* sql`SELECT 1 FROM staff_users WHERE email = ${email} AND role = ${ownerRole}
    UNION ALL SELECT 1 FROM staff_invitations WHERE email = ${email} AND expires_at > ${yield* Clock.currentTimeMillis}`;
  if (conflict)
    return yield* refused("Choose someone who is not an owner and has no pending invitation.");
  return { email, member, owner };
});

const begin = Effect.fnUntraced(function* (
  id: string,
  ownership: number,
  request: Extract<Request["decision"], { kind: "request" }>,
) {
  const { sql } = yield* Database;
  const { email, member, owner } = yield* readCandidate(request);
  yield* sql`INSERT INTO staff_succession (id,ownership,revision,email,member,existing,displaced)
    SELECT ${id}, ${ownership}, access_revision, ${email}, ${member?.id ?? crypto.randomUUID()},
      ${Number(!!member)}, ${owner?.id ?? null} FROM staff_setup`;
});

const complete = Effect.fnUntraced(function* (
  { id, member, email, existing, displaced }: Claim,
  invitation: string,
  now: number,
) {
  const { sql } = yield* Database;
  const date = new Date(now).toISOString();
  if (existing) {
    const [promoted] = yield* sql`UPDATE staff_users SET role = ${ownerRole}, updatedAt = ${date}
      WHERE id = ${member} AND email = ${email} AND emailVerified
      AND (twoFactorEnabled OR NOT EXISTS (SELECT 1 FROM staff_app_required))
      AND EXISTS (SELECT 1 FROM staff_sessions s JOIN staff_successors i ON i.session = s.id
        WHERE i.id = ${invitation} AND s.userId = ${member} AND NOT forDeveloper AND s.expiresAt > ${date})
      RETURNING id`;
    if (!promoted) return yield* stale();
    yield* endAccess(member);
    yield* accessChanged(sql);
  } else {
    yield* sql`INSERT INTO staff_users
      (id, name, email, emailVerified, createdAt, updatedAt, role, getsEmails, twoFactorEnabled)
      SELECT ${member}, name, ${email}, 1, ${date}, ${date}, ${ownerRole}, 0, 1
      FROM staff_successors WHERE id = ${invitation}`;
    yield* sql`INSERT INTO staff_accounts (id,accountId,providerId,userId,password,createdAt,updatedAt)
      SELECT ${crypto.randomUUID()}, ${member}, 'credential', ${member}, password, ${date}, ${date}
      FROM staff_successors WHERE id = ${invitation}`;
    yield* sql`INSERT INTO staff_authenticators (id,secret,backupCodes,userId,verified)
      SELECT ${crypto.randomUUID()}, secret, codes, ${member}, 1 FROM staff_successors WHERE id = ${invitation}`;
    yield* sql`INSERT INTO staff_used_codes (user_id,code,until)
      SELECT ${member}, used, accepted + ${codeLasts} FROM staff_successors WHERE id = ${invitation}`;
  }
  if (displaced) {
    yield* sql`DELETE FROM staff_invitations WHERE email = (SELECT email FROM staff_users WHERE id = ${displaced})`;
    yield* removeMember(displaced);
  }
  const { statement } = yield* lineFor({
    operation: "staff.succession",
    did: "staff.staff.did.staff.succession",
    thing: yield* onlyRefusals(memberThing({ id: member })),
  });
  yield* statement;
  yield* sql`INSERT INTO staff_succession_receipts VALUES (${id},${member},${displaced},${now})`;
  yield* sql`DELETE FROM staff_succession WHERE id = ${id}`;
  yield* sql`DELETE FROM staff_departed_owners`;
  return { state: "completed", member, at: now } as const;
});

export const succession = Effect.fn("succession")(function* ({ id, ownership, decision }: Request) {
  const { sql } = yield* Database;
  const [ready] =
    yield* sql`SELECT 1 FROM staff_setup WHERE initialized_at IS NOT NULL AND ownership = ${ownership}`;
  if (!ready && (decision.kind === "read" || decision.kind === "cancel"))
    return { state: "absent" } as const;
  if (!ready)
    return yield* refused(
      "Check the current site and complete first owner setup before requesting succession.",
    );
  const [receipt] = yield* receipts(
    sql`SELECT member, at FROM staff_succession_receipts WHERE id = ${id}`,
  );
  if (receipt) return { state: "completed", ...receipt } as const;
  let found = yield* currentClaim;
  if (decision.kind === "request" && !found) {
    yield* begin(id, ownership, decision);
    found = yield* currentClaim;
  }
  if (!found || found.id !== id) {
    if (decision.kind === "read" || decision.kind === "cancel" || decision.kind === "object")
      return { state: "absent" } as const;
    return yield* stale();
  }
  if (decision.kind === "object") yield* freeze(id, "host");
  if (found.frozen || decision.kind === "object") return { state: "frozen" } as const;
  if (decision.kind === "cancel") {
    yield* sql`DELETE FROM staff_succession WHERE id = ${id}`;
    return { state: "absent" } as const;
  }
  const now = yield* Clock.currentTimeMillis;
  const [conflict] =
    yield* sql`SELECT 1 FROM staff_invitations WHERE email = ${found.email} AND expires_at > ${now}`;
  if (!found.current || conflict) return { state: "changed" } as const;
  const [previous] =
    yield* invitations(sql`SELECT id, expires AS expiresAt, accepted IS NOT NULL AS accepted
    FROM staff_successors WHERE claim = ${id} AND expires > ${now}`);
  if (decision.kind === "finish") {
    if (!previous?.accepted || decision.invitation !== previous.id) return yield* stale();
    return yield* complete(found, previous.id, now);
  }
  const recipients = yield* contacts(sql`SELECT email FROM staff_users WHERE role = ${ownerRole}
    UNION SELECT email FROM staff_departed_owners WHERE ownership = ${ownership}`);
  const pending = { state: "pending", contacts: recipients.map((one) => one.email) } as const;
  if (decision.kind !== "invite") return { ...pending, invitation: previous ?? null };
  if (decision.previous !== (previous?.id ?? null)) return yield* stale();
  const token = newSecret();
  const invitation = crypto.randomUUID();
  const expiresAt = now + 60 * 60_000;
  yield* sql`DELETE FROM staff_successors WHERE claim = ${id}`;
  yield* sql`INSERT INTO staff_successors (id,claim,token,issued,expires)
    VALUES (${invitation},${id},${yield* hash(token)},${now},${expiresAt})`;
  return {
    ...pending,
    invitation: {
      id: invitation,
      expiresAt,
      accepted: false,
      url: yield* linkTo("succession", token),
    },
  } satisfies typeof SuccessionResult.Type;
}, transaction);
