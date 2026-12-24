import { initializeProjects } from "@repo/projects";
import { replaceTriggers } from "@repo/projects/database";
import { initializeStaff } from "@repo/staff-directory";

/**
 * Takes away what somebody's role in these projects no longer allows. Only an admin can own a
 * Studio, and only an admin or staff can be in one.
 */
function revokeStudio(projects: string) {
  const role = (table: string) => `ifnull((SELECT a.role FROM cloud_access a
    WHERE a.project = ${table}.project AND a.account = OLD.account), '')`;
  return `DELETE FROM staff_member WHERE user_id = OLD.account AND project IN (${projects})
      AND ${role("staff_member")} NOT IN ('admin', iif(owner = 1, 'admin', 'staff'));
    DELETE FROM staff_invitation
      WHERE email = (SELECT email FROM staff_user WHERE id = OLD.account)
      AND project IN (${projects}) AND ${role("staff_invitation")} NOT IN ('admin', 'staff');`;
}
const organizationProjects =
  "SELECT project FROM cloud_project WHERE organization = OLD.organization";

export async function initializeCloud(db: D1Database) {
  await initializeStaff(db);
  await initializeProjects(db);
  const statements = [
    `CREATE TABLE IF NOT EXISTS cloud_personal (
      account TEXT PRIMARY KEY REFERENCES staff_user(id),
      organization TEXT UNIQUE NOT NULL REFERENCES cloud_organization(id)
    ) STRICT`,
    `CREATE TRIGGER cloud_personal_owner AFTER INSERT ON cloud_personal BEGIN
      INSERT INTO cloud_organization VALUES (NEW.organization);
      INSERT INTO cloud_member VALUES (NEW.organization, NEW.account, 'owner');
    END`,
    `CREATE TRIGGER cloud_new_account AFTER INSERT ON staff_user BEGIN
      INSERT INTO cloud_personal VALUES (NEW.id, 'personal-' || lower(hex(randomblob(16))));
    END`,
    `INSERT INTO cloud_personal SELECT id, 'personal-' || lower(hex(randomblob(16))) FROM staff_user
      WHERE NOT EXISTS (SELECT 1 FROM cloud_personal WHERE account = staff_user.id)`,
    `CREATE TABLE IF NOT EXISTS cloud_invitation (
      token_hash TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      role TEXT,
      organization TEXT,
      project TEXT REFERENCES cloud_project(project),
      invited_by TEXT,
      FOREIGN KEY (organization, invited_by) REFERENCES cloud_member ON DELETE CASCADE
    ) STRICT`,
    `CREATE UNIQUE INDEX IF NOT EXISTS cloud_invitee
      ON cloud_invitation(email, ifnull(organization, ''), ifnull(project, ''))`,
    "CREATE INDEX IF NOT EXISTS cloud_inviter ON cloud_invitation(organization, invited_by)",
    `CREATE TRIGGER cloud_member_inviter AFTER UPDATE OF role ON cloud_member BEGIN
      DELETE FROM cloud_invitation
        WHERE organization = OLD.organization AND invited_by = OLD.account;
    END`,
    ...["UPDATE OF role", "DELETE"].map(
      (event, index) => `CREATE TRIGGER cloud_project_inviter_${index}
      AFTER ${event} ON cloud_grant BEGIN
      DELETE FROM cloud_invitation WHERE project = OLD.project AND invited_by = OLD.account;
    END`,
    ),
    `CREATE TRIGGER cloud_studio_owner AFTER INSERT ON cloud_grant
      WHEN NEW.role = 'admin' AND NOT EXISTS (
        SELECT 1 FROM staff_member WHERE project = NEW.project AND owner = 1) BEGIN
      INSERT INTO staff_member (id, project, user_id, owner, permissions)
        VALUES (lower(hex(randomblob(16))), NEW.project, NEW.account, 1, '[]')
        ON CONFLICT(project, user_id) DO UPDATE SET owner = 1;
    END`,
    // An owner who stops being an admin leaves the Studio to another one, if there is any.
    `CREATE TRIGGER cloud_studio_passed_on AFTER DELETE ON staff_member WHEN OLD.owner = 1 BEGIN
      INSERT INTO staff_member (id, project, user_id, owner, permissions)
        SELECT lower(hex(randomblob(16))), a.project, a.account, 1, '[]' FROM cloud_access a
        LEFT JOIN cloud_grant g USING (project, account)
        WHERE a.project = OLD.project AND a.role = 'admin' AND a.account <> OLD.user_id
        ORDER BY ifnull(g.role, '') <> 'admin', g.rowid LIMIT 1
        ON CONFLICT(project, user_id) DO UPDATE SET owner = 1;
    END`,
    `CREATE TRIGGER cloud_studio_member AFTER INSERT ON staff_member
      WHEN NOT EXISTS (SELECT 1 FROM cloud_access
        WHERE project = NEW.project AND account = NEW.user_id) BEGIN
      INSERT INTO cloud_grant (project, organization, account, role)
        SELECT project, organization, NEW.user_id, 'staff' FROM cloud_project
        WHERE project = NEW.project;
    END`,
    `CREATE TABLE IF NOT EXISTS cloud_login (
      token_hash TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL UNIQUE,
      project TEXT,
      read_only INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    ) STRICT`,
    `CREATE TABLE IF NOT EXISTS cloud_cli_session (
      token_hash TEXT PRIMARY KEY,
      account TEXT NOT NULL REFERENCES staff_user(id),
      organization TEXT,
      project TEXT REFERENCES cloud_project(project),
      scopes TEXT NOT NULL,
      staff TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (organization, account) REFERENCES cloud_member ON DELETE CASCADE
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS cloud_cli_membership ON cloud_cli_session(organization, account)",
    "CREATE INDEX IF NOT EXISTS cloud_cli_expiry ON cloud_cli_session(expires_at)",
    `CREATE TRIGGER cloud_password_reset AFTER UPDATE OF password ON staff_account BEGIN
      DELETE FROM cloud_cli_session WHERE account = NEW.userId;
      DELETE FROM cloud_credential WHERE account = NEW.userId;
      DELETE FROM cloud_invitation WHERE invited_by = NEW.userId;
      DELETE FROM staff_invitation WHERE issued_by IN (
        SELECT id FROM staff_member WHERE user_id = NEW.userId);
    END`,
    `CREATE TRIGGER cloud_revoke_project_session AFTER DELETE ON cloud_grant
      WHEN NOT EXISTS (SELECT 1 FROM cloud_access WHERE project = OLD.project AND account = OLD.account)
      AND OLD.account IS NOT (SELECT deleted_by FROM cloud_project WHERE project = OLD.project) BEGIN
      DELETE FROM cloud_cli_session WHERE project = OLD.project AND account = OLD.account;
    END`,
    ...["UPDATE OF role", "DELETE"].map(
      (event, index) => `CREATE TRIGGER cloud_studio_revoked_${index}
      AFTER ${event} ON cloud_grant BEGIN ${revokeStudio("OLD.project")} END`,
    ),
    `CREATE TRIGGER cloud_changed_member AFTER UPDATE OF role ON cloud_member
      WHEN NEW.role <> OLD.role BEGIN
      DELETE FROM cloud_cli_session WHERE account = OLD.account AND project IN (
        ${organizationProjects} EXCEPT SELECT project FROM cloud_access WHERE account = OLD.account);
      ${revokeStudio(organizationProjects)}
    END`,
    `CREATE TRIGGER cloud_removed_member AFTER DELETE ON cloud_member BEGIN
      ${revokeStudio(organizationProjects)}
    END`,
  ];
  await db.batch(replaceTriggers(statements).map((sql) => db.prepare(sql)));
}
