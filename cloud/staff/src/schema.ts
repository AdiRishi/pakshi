import { initializeProjects } from "@repo/projects";
import { initializeStaff } from "@repo/staff-directory";

function revokeProjectStaff(trigger: string, event: string) {
  return `CREATE TRIGGER IF NOT EXISTS ${trigger} AFTER ${event} ON cloud_grant
    WHEN NOT EXISTS (SELECT 1 FROM cloud_access
      WHERE project = OLD.project AND account = OLD.account AND role IN ('staff', 'admin')) BEGIN
    DELETE FROM staff_member WHERE user_id = OLD.account
      AND project = OLD.project;
    DELETE FROM staff_invitation WHERE email = (SELECT email FROM staff_user WHERE id = OLD.account)
      AND project = OLD.project;
  END`;
}

export async function initializeCloud(db: D1Database) {
  await initializeStaff(db);
  await initializeProjects(db);
  const statements = [
    `CREATE TABLE IF NOT EXISTS cloud_personal (
      account TEXT PRIMARY KEY REFERENCES staff_user(id),
      organization TEXT UNIQUE NOT NULL REFERENCES cloud_organization(id)
    ) STRICT`,
    `CREATE TRIGGER IF NOT EXISTS cloud_personal_owner AFTER INSERT ON cloud_personal BEGIN
      INSERT INTO cloud_organization VALUES (NEW.organization);
      INSERT INTO cloud_member VALUES (NEW.organization, NEW.account, 'owner');
    END`,
    `CREATE TRIGGER IF NOT EXISTS cloud_new_account AFTER INSERT ON staff_user BEGIN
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
    `CREATE TRIGGER IF NOT EXISTS cloud_member_inviter AFTER UPDATE OF role ON cloud_member BEGIN
      DELETE FROM cloud_invitation
        WHERE organization = OLD.organization AND invited_by = OLD.account;
    END`,
    ...["UPDATE OF role", "DELETE"].map(
      (event, index) => `CREATE TRIGGER IF NOT EXISTS cloud_project_inviter_${index}
      AFTER ${event} ON cloud_grant BEGIN
      DELETE FROM cloud_invitation WHERE project = OLD.project AND invited_by = OLD.account;
    END`,
    ),
    ...["INSERT", "UPDATE OF role"].map(
      (event, index) => `CREATE TRIGGER IF NOT EXISTS cloud_studio_owner_${index}
      AFTER ${event} ON cloud_grant WHEN NEW.role = 'admin' AND NOT EXISTS (
        SELECT 1 FROM staff_member WHERE project = NEW.project AND owner = 1) BEGIN
      INSERT INTO staff_member (id, project, user_id, owner, permissions)
        VALUES (lower(hex(randomblob(16))), NEW.project, NEW.account, 1, '[]')
        ON CONFLICT(project, user_id) DO UPDATE SET owner = 1;
    END`,
    ),
    `CREATE TRIGGER IF NOT EXISTS cloud_studio_member AFTER INSERT ON staff_member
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
    `CREATE TRIGGER IF NOT EXISTS cloud_password_reset AFTER UPDATE OF password ON staff_account BEGIN
      DELETE FROM cloud_cli_session WHERE account = NEW.userId;
    END`,
    `CREATE TRIGGER IF NOT EXISTS cloud_revoke_project_session AFTER DELETE ON cloud_grant
      WHEN NOT EXISTS (SELECT 1 FROM cloud_access WHERE project = OLD.project AND account = OLD.account) BEGIN
      DELETE FROM cloud_cli_session WHERE project = OLD.project AND account = OLD.account;
    END`,
    revokeProjectStaff("cloud_removed_project_staff", "DELETE"),
    revokeProjectStaff("cloud_changed_project_staff", "UPDATE OF role"),
    `CREATE TRIGGER IF NOT EXISTS cloud_changed_member AFTER UPDATE OF role ON cloud_member
      WHEN NEW.role <> OLD.role BEGIN
      DELETE FROM cloud_cli_session WHERE account = OLD.account AND project IN (
        SELECT project FROM cloud_project WHERE organization = OLD.organization
        EXCEPT SELECT project FROM cloud_access WHERE account = OLD.account);
      DELETE FROM staff_member WHERE user_id = OLD.account
        AND project IN (
          SELECT project FROM cloud_project WHERE organization = OLD.organization
          EXCEPT SELECT project FROM cloud_access
            WHERE account = OLD.account AND role IN ('staff', 'admin'));
      DELETE FROM staff_invitation
        WHERE email = (SELECT email FROM staff_user WHERE id = OLD.account)
        AND project IN (
          SELECT project FROM cloud_project WHERE organization = OLD.organization
          EXCEPT SELECT project FROM cloud_access
            WHERE account = OLD.account AND role IN ('staff', 'admin'));
    END`,
    `CREATE TRIGGER IF NOT EXISTS cloud_revoke_staff AFTER DELETE ON cloud_member BEGIN
      DELETE FROM staff_member WHERE user_id = OLD.account AND project
        IN (SELECT project FROM cloud_project WHERE organization = OLD.organization);
      DELETE FROM staff_invitation WHERE email = (SELECT email FROM staff_user WHERE id = OLD.account)
        AND project
        IN (SELECT project FROM cloud_project WHERE organization = OLD.organization);
    END`,
  ];
  await db.batch(statements.map((sql) => db.prepare(sql)));
}
