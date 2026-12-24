import { replaceTriggers } from "./database.ts";

export async function initializeProjects(db: D1Database) {
  const statements = [
    `CREATE TABLE IF NOT EXISTS cloud_organization (
      id TEXT PRIMARY KEY
    ) STRICT`,
    `CREATE TABLE IF NOT EXISTS cloud_member (
      organization TEXT NOT NULL REFERENCES cloud_organization(id),
      account TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'guest')),
      PRIMARY KEY (organization, account)
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS cloud_account ON cloud_member(account)",
    `CREATE TABLE IF NOT EXISTS cloud_project (
      project TEXT PRIMARY KEY,
      organization TEXT NOT NULL REFERENCES cloud_organization(id),
      revision INTEGER NOT NULL DEFAULT 1,
      deleted_at INTEGER,
      deleted_by TEXT,
      erased_at INTEGER
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS cloud_owner ON cloud_project(organization)",
    `CREATE TABLE IF NOT EXISTS cloud_domain (
      hostname TEXT PRIMARY KEY,
      project TEXT NOT NULL REFERENCES cloud_project(project)
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS cloud_project_domains ON cloud_domain(project)",
    `CREATE TABLE IF NOT EXISTS cloud_grant (
      project TEXT NOT NULL REFERENCES cloud_project(project),
      organization TEXT NOT NULL,
      account TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('reader', 'builder', 'publisher', 'staff', 'admin')),
      PRIMARY KEY (project, account),
      FOREIGN KEY (organization, account) REFERENCES cloud_member ON DELETE CASCADE
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS cloud_grantee ON cloud_grant(organization, account)",
    `CREATE TRIGGER cloud_member_removed
      BEFORE DELETE ON cloud_member BEGIN
        UPDATE cloud_project SET revision = revision + 1 WHERE project IN (
          SELECT project FROM cloud_grant WHERE organization = OLD.organization AND account = OLD.account
        );
      END`,
    `CREATE TRIGGER cloud_external_member
      BEFORE INSERT ON cloud_grant BEGIN
        INSERT INTO cloud_member (organization, account, role) VALUES (NEW.organization, NEW.account, 'guest')
        ON CONFLICT DO NOTHING;
      END`,
    `CREATE VIEW IF NOT EXISTS cloud_access AS
      SELECT p.project, p.organization, m.account,
        CASE WHEN m.role IN ('owner', 'admin') THEN 'admin' ELSE g.role END AS role
      FROM cloud_project p JOIN cloud_member m USING (organization)
      LEFT JOIN cloud_grant g USING (project, organization, account)
      WHERE p.deleted_at IS NULL AND (m.role IN ('owner', 'admin') OR g.role IS NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS cloud_credential (
      id TEXT PRIMARY KEY,
      project TEXT NOT NULL REFERENCES cloud_project(project),
      organization TEXT NOT NULL,
      account TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      scopes TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (organization, account) REFERENCES cloud_member ON DELETE CASCADE
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS cloud_project_tokens ON cloud_credential(project, account)",
    "CREATE INDEX IF NOT EXISTS cloud_member_tokens ON cloud_credential(organization, account)",
    `CREATE TRIGGER cloud_member_changed
      AFTER UPDATE OF role ON cloud_member WHEN NEW.role <> OLD.role BEGIN
        DELETE FROM cloud_credential WHERE organization = OLD.organization AND account = OLD.account;
      END`,
    `CREATE TRIGGER cloud_grant_changed
      AFTER UPDATE OF role ON cloud_grant WHEN NEW.role <> OLD.role BEGIN
        DELETE FROM cloud_credential WHERE project = OLD.project AND account = OLD.account;
      END`,
    `CREATE TRIGGER cloud_grant_removed
      AFTER DELETE ON cloud_grant BEGIN
        DELETE FROM cloud_credential WHERE project = OLD.project AND account = OLD.account;
      END`,
  ];
  await db.batch(replaceTriggers(statements).map((sql) => db.prepare(sql)));
}
