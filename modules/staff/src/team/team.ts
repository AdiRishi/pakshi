import type { InputOf } from "@repo/module/contract";
import { Call, Database, rowsOf, staffReader, staffRefusal, tell } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { team } from "../contract/index.ts";
import { ownerRole } from "../contract/role.ts";
import { forStaff } from "../texts/staff/index.ts";
import { isAppRequired } from "./app-required.ts";
import { accessChanged, nameRole, readRoles } from "./roles.ts";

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
  isReplacement: Schema.BooleanFromBit,
});

/** Who asks. The code of a site can ask for much, and never for who works on it. */
export const signedInStaff = Effect.gen(function* () {
  const { staff } = yield* Call;
  return staff ?? (yield* staffRefusal("not_allowed", forStaff.said("role.onlyOwner")));
});

export const isOwner = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [admin] = yield* sql`SELECT 1 FROM staff_users WHERE id = ${id} AND role = ${ownerRole}`;
  return admin !== undefined;
});

export const signedInOwner = Effect.gen(function* () {
  const staff = yield* signedInStaff;
  if (!(yield* isOwner(staff.id)))
    return yield* staffRefusal("not_allowed", forStaff.said("role.onlyOwner"));
  return staff;
});

export const checkRole = Effect.fnUntraced(function* (role: string) {
  if ((yield* readRoles).has(role)) return;
  return yield* staffRefusal("not_found", forStaff.said("role.gone"), { fields: ["role"] });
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
    execute: () => sql`SELECT id, email, role, expires_at AS expiresAt,
      replacement IS NOT NULL AS isReplacement FROM staff_invitations
      WHERE expires_at > ${now} ORDER BY email`,
  });
  const roles = yield* readRoles;
  yield* signedInStaff;
  const [succession] = yield* rowsOf(
    Schema.Struct({ id: Schema.String, email: Schema.String, frozen: Schema.BooleanFromBit }),
  )(sql`SELECT id,email,objection IS NOT NULL AS frozen FROM staff_succession`);
  const reader = yield* staffReader;
  const named = <Person extends { readonly role: string }>(person: Person) => ({
    ...person,
    role: nameRole(roles, person.role, reader),
  });
  return {
    members: (yield* readMembers()).map(named),
    invitations: (yield* readInvitations()).map(({ isReplacement, ...invitation }) => ({
      ...named(invitation),
      ...(isReplacement && { isReplacement: true as const }),
    })),
    isAppRequired: yield* isAppRequired,
    ...(succession && { succession }),
  };
});

const readGone = rowsOf(Schema.Struct({ email: Schema.String }));

/** Undoes a change to a member if there was none, or if the site has no owner any more. */
const checkChange = Effect.fnUntraced(function* (isThere: boolean) {
  if (!isThere) return yield* staffRefusal("not_found", forStaff.said("member.gone"));
  const { sql } = yield* Database;
  const [owner] = yield* sql`SELECT 1 FROM staff_users WHERE role = ${ownerRole} LIMIT 1`;
  if (!owner) return yield* staffRefusal("condition", forStaff.said("member.lastOwner"));
  yield* accessChanged(sql);
});

export const changeRole = Effect.fnUntraced(function* ({
  id,
  role,
}: InputOf<typeof team, "change_role">) {
  yield* signedInStaff;
  yield* checkRole(role);
  const { sql } = yield* Database;
  const [changed] = yield* sql`UPDATE staff_users SET role = ${role} WHERE id = ${id} RETURNING id`;
  yield* checkChange(changed !== undefined);
  // Else a former owner could still let in the people whom they invited.
  if (role !== ownerRole) yield* sql`DELETE FROM staff_invitations WHERE invited_by = ${id}`;
});

/** Their sessions, links and the invitations that they sent go with them. */
export const remove = Effect.fnUntraced(function* ({ id }: InputOf<typeof team, "remove">) {
  yield* signedInOwner;
  yield* removeMember(id);
});

export const removeMember = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM staff_verifications WHERE value = ${id}`;
  const [gone] = yield* readGone(sql`DELETE FROM staff_users WHERE id = ${id} RETURNING email`);
  yield* checkChange(gone !== undefined);
  if (gone) yield* tell(team, "left", gone);
});
