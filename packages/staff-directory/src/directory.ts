import {
  permissions,
  type Invitation,
  type Member,
  type ModulePermission,
  type Session,
} from "@repo/permissions";
import { Grants } from "@repo/permissions/schema";
import { initializeSignIn } from "@repo/sign-in";
import * as Schema from "effect/Schema";

/** What the site's modules offer to staff. */
export interface SiteAccess {
  readonly modules: readonly string[];
  readonly timeZone?: string | undefined;
  readonly permissions: readonly ModulePermission[];
}

const lifetime = 48 * 60 * 60 * 1000;
const decodeGrants = Schema.decodeSync(Schema.fromJsonString(Grants));

export async function initializeStaff(db: D1Database) {
  await initializeSignIn(db);
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS staff_attempt (
      bucket INTEGER PRIMARY KEY,
      attempts INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    ) STRICT`),
    db.prepare(`CREATE TABLE IF NOT EXISTS staff_member (
      id TEXT PRIMARY KEY,
      project TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES staff_user(id),
      owner INTEGER NOT NULL,
      permissions TEXT NOT NULL,
      UNIQUE(project, user_id)
    ) STRICT`),
    db.prepare(
      "CREATE UNIQUE INDEX IF NOT EXISTS staff_owner ON staff_member(project) WHERE owner = 1",
    ),
    db.prepare("DROP TRIGGER IF EXISTS staff_cancel_reset"),
    db.prepare(`CREATE TRIGGER staff_cancel_reset
      AFTER DELETE ON staff_member
      BEGIN
        DELETE FROM staff_verification WHERE value = OLD.user_id AND identifier GLOB 'reset:' || OLD.id || ':*';
      END`),
    db.prepare(`CREATE TABLE IF NOT EXISTS staff_invitation (
      id TEXT PRIMARY KEY,
      project TEXT NOT NULL,
      email TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      issued_by TEXT REFERENCES staff_member(id) ON DELETE CASCADE,
      permissions TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      UNIQUE(project, email)
    ) STRICT`),
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS staff_bootstrap
      ON staff_invitation(project) WHERE issued_by IS NULL`),
    db.prepare("DROP TRIGGER IF EXISTS staff_revoke_invitations"),
    db.prepare(`CREATE TRIGGER staff_revoke_invitations
      AFTER UPDATE OF permissions ON staff_member
      BEGIN
        DELETE FROM staff_invitation WHERE issued_by = OLD.id AND EXISTS (
          SELECT 'team.manage'
          UNION SELECT value FROM json_each(staff_invitation.permissions)
          EXCEPT SELECT value FROM json_each(NEW.permissions)
        );
      END`),
  ]);
}

async function tokenHash(token: string) {
  const bytes = new TextEncoder().encode(token);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
}

interface MemberRow {
  id: string;
  email: string;
  name: string;
  owner: number;
  permissions: string;
}

function member(row: MemberRow, available: readonly string[]): Member {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    owner: Boolean(row.owner),
    permissions: row.owner ? [...available] : [...decodeGrants(row.permissions)],
  };
}

interface InvitationRow {
  id: string;
  email: string;
  permissions: string;
  expires_at: number;
}

const selectMembers = `SELECT m.id, u.email, u.name, m.owner, m.permissions
  FROM staff_member m JOIN staff_user u ON u.id = m.user_id WHERE m.project = ?`;

const withinGrants = `EXISTS (
  SELECT 1 FROM staff_member actor WHERE actor.id = ? AND actor.project = target.project
    AND (actor.owner = 1 OR (actor.permissions = ? AND NOT EXISTS (
      SELECT value FROM json_each(target.permissions)
      EXCEPT SELECT value FROM json_each(actor.permissions)
    )))
)`;

/** Whether a member holds a permission now. The operator holds every one. */
export async function memberAllows(
  db: D1Database,
  project: string,
  actor: string,
  permission: string,
  hasAccess?: (account: string) => Promise<boolean>,
) {
  if (actor === "operator") return true;
  const row = await db
    .prepare("SELECT user_id, owner, permissions FROM staff_member WHERE project = ? AND id = ?")
    .bind(project, actor)
    .first<Pick<MemberRow, "owner" | "permissions"> & { user_id: string }>();
  return (
    row !== null &&
    (row.owner === 1 || decodeGrants(row.permissions).includes(permission)) &&
    (!hasAccess || (await hasAccess(row.user_id)))
  );
}

export function directory(
  db: D1Database,
  project: string,
  { modules, timeZone, permissions: declared }: SiteAccess = { modules: [], permissions: [] },
) {
  const available = [...new Set([...permissions, ...declared.map(({ id }) => id)])];

  function findMember(email: string) {
    return db
      .prepare(`${selectMembers} AND u.email = ?`)
      .bind(project, email.toLowerCase())
      .first<MemberRow>();
  }

  async function session(userId: string): Promise<Session | null> {
    const row = await db
      .prepare(`${selectMembers} AND m.user_id = ?`)
      .bind(project, userId)
      .first<MemberRow>();
    return (
      row && {
        ...member(row, available),
        project,
        modules,
        ...(timeZone !== undefined && { timeZone }),
        available: declared,
      }
    );
  }

  async function team() {
    const users = await db
      .prepare(`${selectMembers} ORDER BY m.owner DESC, u.email`)
      .bind(project)
      .all<MemberRow>();
    const pending = await db
      .prepare(`SELECT id, email, permissions, expires_at FROM staff_invitation
      WHERE project = ? AND expires_at > ? ORDER BY email`)
      .bind(project, Date.now())
      .all<InvitationRow>();
    const invitations = pending.results.map((row): Invitation => ({
      id: row.id,
      email: row.email,
      permissions: [...decodeGrants(row.permissions)],
      expiresAt: row.expires_at,
    }));
    return { members: users.results.map((row) => member(row, available)), invitations };
  }

  async function bootstrap(email: string) {
    const token = crypto.randomUUID();
    const result = await db
      .prepare(`INSERT OR REPLACE INTO staff_invitation
      (id, project, email, token_hash, permissions, expires_at)
      SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (
        SELECT 1 FROM staff_member WHERE project = ? AND owner = 1
      )`)
      .bind(
        crypto.randomUUID(),
        project,
        email,
        await tokenHash(token),
        JSON.stringify(available),
        Date.now() + lifetime,
        project,
      )
      .run();
    return result.meta.changes ? { token } : null;
  }

  async function invite(actor: Session, email: string, grants: readonly string[]) {
    const token = crypto.randomUUID();
    const now = Date.now();
    const result = await db
      .prepare(`INSERT INTO staff_invitation
      (id, project, email, token_hash, permissions, expires_at, issued_by)
      SELECT ?, ?, ?, ?, ?, ?, id FROM staff_member
      WHERE id = ? AND project = ? AND (owner = 1 OR permissions = ?) AND NOT EXISTS (
        ${selectMembers} AND u.email = ?
      )
      ON CONFLICT(project, email) DO UPDATE SET
        id = excluded.id, token_hash = excluded.token_hash, permissions = excluded.permissions,
        expires_at = excluded.expires_at, issued_by = excluded.issued_by
      WHERE expires_at <= ?`)
      .bind(
        crypto.randomUUID(),
        project,
        email,
        await tokenHash(token),
        JSON.stringify(grants),
        now + lifetime,
        actor.id,
        project,
        JSON.stringify(actor.permissions),
        project,
        email,
        now,
      )
      .run();
    return result.meta.changes ? { token } : null;
  }

  async function invitation(token: string) {
    return db
      .prepare(`SELECT id, email FROM staff_invitation
      WHERE project = ? AND token_hash = ? AND expires_at > ?`)
      .bind(project, await tokenHash(token), Date.now())
      .first<{ id: string; email: string }>();
  }

  async function redeem(invitationId: string, userId: string) {
    const [grant] = await db.batch([
      db
        .prepare(`INSERT INTO staff_member (id, project, user_id, owner, permissions)
        SELECT ?, project, ?, issued_by IS NULL, permissions FROM staff_invitation
        WHERE id = ? AND project = ? AND expires_at > ?`)
        .bind(crypto.randomUUID(), userId, invitationId, project, Date.now()),
      db
        .prepare("DELETE FROM staff_invitation WHERE id = ? AND project = ?")
        .bind(invitationId, project),
    ]);
    return grant?.meta.changes ? session(userId) : null;
  }

  async function cancel(actor: Session, id: string) {
    const result = await db
      .prepare(`DELETE FROM staff_invitation AS target
      WHERE project = ? AND id = ? AND issued_by IS NOT NULL AND ${withinGrants}`)
      .bind(project, id, actor.id, JSON.stringify(actor.permissions))
      .run();
    return result.meta.changes > 0;
  }

  async function changeMember(actor: Session, id: string, grants: readonly string[] | null) {
    if (actor.id === id) return false;
    const target = `WHERE project = ? AND id = ? AND owner = 0 AND ${withinGrants}`;
    const params = [project, id, actor.id, JSON.stringify(actor.permissions)];
    const change = grants
      ? db
          .prepare(`UPDATE staff_member AS target SET permissions = ? ${target}`)
          .bind(JSON.stringify(grants), ...params)
      : db.prepare(`DELETE FROM staff_member AS target ${target}`).bind(...params);
    return (await change.run()).meta.changes > 0;
  }

  /** Both changes happen in one transaction. The former owner keeps every permission that the site has. */
  async function handOver(owner: Session, id: string) {
    const offered = [...new Set(["team.manage", ...declared.map((permission) => permission.id)])];
    const [given] = await db.batch([
      db
        .prepare(`UPDATE staff_member SET owner = 0, permissions = ?1
          WHERE project = ?2 AND id = ?3 AND owner = 1 AND EXISTS (
            SELECT 1 FROM staff_member WHERE project = ?2 AND id = ?4 AND owner = 0)`)
        .bind(JSON.stringify(offered), project, owner.id, id),
      db
        .prepare("UPDATE staff_member SET owner = 1 WHERE changes() = 1 AND project = ? AND id = ?")
        .bind(project, id),
    ]);
    return given !== undefined && given.meta.changes > 0;
  }

  return {
    available,
    findMember,
    session,
    team,
    bootstrap,
    invite,
    invitation,
    redeem,
    cancel,
    changeMember,
    handOver,
  };
}
