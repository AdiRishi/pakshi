import type { InputOf } from "@repo/module/contract";
import { Call, Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import type { team } from "../contract/index.ts";
import { ownerRole } from "../contract/role.ts";
import { nameRole, readRoles } from "./roles.ts";

const StoredMember = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  email: Schema.String,
  role: Schema.String,
  hasAuthenticator: Schema.BooleanFromBit,
  getsEmails: Schema.BooleanFromBit,
});
const StoredInvitation = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  role: Schema.String,
  expiresAt: Schema.Int,
});

/** Who asks. The code of a site can ask for much, and never for who works on it. */
export const signedInStaff = Effect.gen(function* () {
  const { staff } = yield* Call;
  return (
    staff ??
    (yield* staffRefusal("not_allowed", {
      en: "Only an owner who is signed in to Studio can do this.",
      fr: "Seul un propriétaire connecté à Studio peut faire cela.",
    }))
  );
});

export const checkRole = Effect.fnUntraced(function* (role: string) {
  if ((yield* readRoles).has(role)) return;
  return yield* staffRefusal(
    "not_found",
    { en: "This role isn't there any more.", fr: "Ce rôle n'existe plus." },
    { fields: ["role"] },
  );
});

export const list = Effect.gen(function* () {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const readMembers = SqlSchema.findAll({
    Request: Schema.Void,
    Result: StoredMember,
    execute: () => sql`SELECT id, name, email, role, getsEmails,
      coalesce(twoFactorEnabled, 0) AS hasAuthenticator FROM staff_users ORDER BY name, email`,
  });
  const readInvitations = SqlSchema.findAll({
    Request: Schema.Void,
    Result: StoredInvitation,
    execute: () => sql`SELECT id, email, role, expires_at AS expiresAt FROM staff_invitations
      WHERE expires_at > ${now} ORDER BY email`,
  });
  const roles = yield* readRoles;
  const { language } = yield* signedInStaff;
  const named = <Person extends { readonly role: string }>(person: Person) => ({
    ...person,
    role: nameRole(roles, person.role, language),
  });
  return {
    members: (yield* readMembers()).map(named),
    invitations: (yield* readInvitations()).map(named),
  };
});

/**
 * Runs a change to one member, whose first statement returns their row. It undoes the change if the
 * site would lose its last owner, also when two owners do this to each other at the same moment.
 */
const change = Effect.fnUntraced(function* (
  statements: readonly [Statement<object>, ...Statement<object>[]],
) {
  const { sql, batch, guard } = yield* Database;
  const [found] = yield* batch([
    ...statements,
    guard(
      "staff_owner",
      sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM staff_users WHERE role = ${ownerRole})`,
    ),
  ]).pipe(
    Effect.catchTag("RuleBroken", () =>
      staffRefusal("condition", {
        en: "A site needs an owner. Make somebody else an owner first.",
        fr: "Un site a besoin d'un propriétaire. Donnez d'abord ce rôle à quelqu'un d'autre.",
      }),
    ),
  );
  if (!found?.length)
    return yield* staffRefusal("not_found", {
      en: "This person isn't on the team any more.",
      fr: "Cette personne ne fait plus partie de l'équipe.",
    });
});

export const changeRole = Effect.fnUntraced(function* ({
  id,
  role,
}: InputOf<typeof team, "change_role">) {
  yield* signedInStaff;
  yield* checkRole(role);
  const { sql } = yield* Database;
  return yield* change([
    sql`UPDATE staff_users SET role = ${role} WHERE id = ${id} RETURNING id`,
    // Else a former owner could still let in the people whom they invited.
    sql`DELETE FROM staff_invitations WHERE invited_by = ${id} AND ${role} <> ${ownerRole}`,
  ]);
});

/** Their sessions, links and the invitations that they sent go with them. */
export const remove = Effect.fnUntraced(function* ({ id }: InputOf<typeof team, "remove">) {
  yield* signedInStaff;
  const { sql } = yield* Database;
  return yield* change([sql`DELETE FROM staff_users WHERE id = ${id} RETURNING id`]);
});
