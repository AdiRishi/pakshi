import type { OrganizationRole, ProjectRole } from "@repo/cloud-contract";
import { token, tokenHash } from "@repo/projects/database";

import { CloudError } from "./access.ts";

const lifetime = 48 * 60 * 60_000;
const columns = "(token_hash, email, expires_at, role, organization, project, invited_by)";

interface Issued {
  readonly token: string;
  readonly expiresAt: number;
}

async function issue(
  db: D1Database,
  email: string,
  from: string,
  values: readonly string[],
): Promise<Issued | null> {
  const secret = token();
  const expiresAt = Date.now() + lifetime;
  const result = await db
    .prepare(`INSERT OR REPLACE INTO cloud_invitation ${columns} SELECT ?1, ?2, ?3, ${from}`)
    .bind(await tokenHash(secret), email, expiresAt, ...values)
    .run();
  return result.meta.changes ? { token: secret, expiresAt } : null;
}

/** Invites somebody to have an account, without access to anything. */
export async function inviteAccount(db: D1Database, email: string) {
  const issued = await issue(
    db,
    email,
    "NULL, NULL, NULL, NULL WHERE NOT EXISTS (SELECT 1 FROM staff_user WHERE email = ?2)",
    [],
  );
  if (!issued) throw new CloudError(409, "This person already has a Cloud account.");
  return issued;
}

export async function inviteToProject(
  db: D1Database,
  input: { account: string; project: string; email: string; role: ProjectRole },
) {
  const issued = await issue(
    db,
    input.email,
    `?4, organization, project, account FROM cloud_access
      WHERE project = ?5 AND account = ?6 AND role = 'admin' AND NOT EXISTS (
        SELECT 1 FROM cloud_access JOIN staff_user ON id = account
        WHERE project = ?5 AND email = ?2)`,
    [input.role, input.project, input.account],
  );
  if (!issued)
    throw new CloudError(
      409,
      `This person already has a role in ${input.project}. Change it with pakshi projects grant.`,
    );
  return issued;
}

export async function inviteToOrganization(
  db: D1Database,
  input: { account: string; organization: string; email: string; role: OrganizationRole },
) {
  const issued = await issue(
    db,
    input.email,
    `?4, organization, NULL, account FROM cloud_member
      WHERE organization = ?5 AND account = ?6 AND role = 'owner' AND NOT EXISTS (
        SELECT 1 FROM cloud_member JOIN staff_user ON id = account
        WHERE organization = ?5 AND email = ?2 AND role <> 'guest')`,
    [input.role, input.organization, input.account],
  );
  if (!issued)
    throw new CloudError(
      409,
      `This person is already in ${input.organization}. Change their role with pakshi organizations member.`,
    );
  return issued;
}

/** Ends an invitation that nobody has accepted yet. */
export async function withdrawInvitation(
  db: D1Database,
  email: string,
  target: { project: string } | { organization: string },
) {
  const [where, value] =
    "project" in target
      ? ["project = ?", target.project]
      : ["project IS NULL AND organization = ?", target.organization];
  const result = await db
    .prepare(`DELETE FROM cloud_invitation WHERE email = ? AND ${where}`)
    .bind(email, value)
    .run();
  return result.meta.changes > 0;
}

/** What the holder of an invitation's link may know before accepting it. */
export async function readInvitation(db: D1Database, secret: string) {
  const row = await db
    .prepare(`SELECT email, project, organization, role,
        EXISTS (SELECT 1 FROM staff_user u WHERE u.email = i.email) AS existing
      FROM cloud_invitation i WHERE token_hash = ? AND expires_at > ?`)
    .bind(await tokenHash(secret), Date.now())
    .first<{
      email: string;
      project: string | null;
      organization: string | null;
      role: string | null;
      existing: number;
    }>();
  if (!row) throw new CloudError(410, "This invitation is invalid or expired.");
  return { ...row, existing: row.existing === 1 };
}

export async function acceptInvitation(db: D1Database, secret: string, account: string) {
  const digest = await tokenHash(secret);
  const now = Date.now();
  const joined = await db
    .prepare(`SELECT ifnull(i.project, i.organization) AS place FROM cloud_invitation i
      WHERE token_hash = ?1 AND (
        EXISTS (SELECT 1 FROM cloud_access a WHERE a.project = i.project AND a.account = ?2)
        OR i.project IS NULL AND EXISTS (SELECT 1 FROM cloud_member m
          WHERE m.organization = i.organization AND m.account = ?2 AND m.role <> 'guest'))`)
    .bind(digest, account)
    .first<string>("place");
  if (joined)
    throw new CloudError(
      409,
      `You already have a role in ${joined}. Ask the person who invited you to change it.`,
    );
  const valid = "FROM cloud_invitation WHERE token_hash = ?1 AND expires_at > ?2";
  const results = await db.batch([
    db
      .prepare(`INSERT INTO cloud_member (organization, account, role)
        SELECT organization, ?3, role ${valid} AND organization IS NOT NULL AND project IS NULL
        ON CONFLICT(organization, account) DO UPDATE SET role = excluded.role WHERE role = 'guest'`)
      .bind(digest, now, account),
    db
      .prepare(`UPDATE cloud_project SET revision = revision + 1
        WHERE project = (SELECT project ${valid})`)
      .bind(digest, now),
    db
      .prepare(`INSERT INTO cloud_grant (project, organization, account, role)
        SELECT project, organization, ?3, role ${valid} AND project IS NOT NULL
        ON CONFLICT DO NOTHING`)
      .bind(digest, now, account),
    db.prepare(`DELETE ${valid}`).bind(digest, now),
  ]);
  if (!results[3]?.meta.changes)
    throw new CloudError(410, "This invitation is invalid or expired.");
}
