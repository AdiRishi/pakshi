import { Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { Role } from "../contract/roles.ts";

const StoredMember = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  email: Schema.String,
  role: Role,
  hasAuthenticator: Schema.BooleanFromBit,
  getsEmails: Schema.BooleanFromBit,
});
const StoredInvitation = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  role: Role,
  expiresAt: Schema.Int,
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
  return { members: yield* readMembers(), invitations: yield* readInvitations() };
}).pipe(Effect.orDie, Effect.withSpan("staff.list"));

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
      sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM staff_users WHERE role = 'owner')`,
    ),
  ]).pipe(
    Effect.catchTags({
      RuleBroken: () =>
        staffRefusal("condition", {
          en: "A site needs an owner. Make somebody else an owner first.",
          fr: "Un site a besoin d'un propriétaire. Donnez d'abord ce rôle à quelqu'un d'autre.",
        }),
      SqlError: Effect.die,
    }),
  );
  if (!found?.length)
    return yield* staffRefusal("not_found", {
      en: "This person isn't on the team any more.",
      fr: "Cette personne ne fait plus partie de l'équipe.",
    });
  return null;
});

export const changeRole = Effect.fn("staff.change_role")(function* ({
  id,
  role,
}: {
  readonly id: string;
  readonly role: Role;
}) {
  const { sql } = yield* Database;
  return yield* change([
    sql`UPDATE staff_users SET role = ${role} WHERE id = ${id} RETURNING id`,
    // Else a former owner could still let in the people whom they invited.
    sql`DELETE FROM staff_invitations WHERE invited_by = ${id} AND ${role} <> 'owner'`,
  ]);
});

/** Their sessions, links and the invitations that they sent go with them. */
export const remove = Effect.fn("staff.remove")(function* ({ id }: { readonly id: string }) {
  const { sql } = yield* Database;
  return yield* change([sql`DELETE FROM staff_users WHERE id = ${id} RETURNING id`]);
});
