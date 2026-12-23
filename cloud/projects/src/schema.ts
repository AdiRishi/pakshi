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
      organization TEXT REFERENCES cloud_organization(id),
      revision INTEGER NOT NULL DEFAULT 1,
      published INTEGER NOT NULL DEFAULT 0,
      source TEXT,
      drafts TEXT,
      preview_id TEXT UNIQUE,
      hostname TEXT UNIQUE,
      expires_at INTEGER,
      author_hash TEXT,
      invitation_hash TEXT,
      session_hash TEXT,
      CHECK ((preview_id IS NULL) = (hostname IS NULL) AND (hostname IS NULL) = (expires_at IS NULL)),
      CHECK (organization IS NOT NULL OR published = 0),
      CHECK (
        (organization IS NULL AND preview_id IS NOT NULL AND source IS NOT NULL AND
          author_hash IS NOT NULL AND (invitation_hash IS NULL) <> (session_hash IS NULL))
        OR (author_hash IS NULL AND invitation_hash IS NULL AND session_hash IS NULL AND
          (organization IS NOT NULL OR (preview_id IS NULL AND source IS NULL AND drafts IS NULL)))
      )
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS cloud_owner ON cloud_project(organization)",
    "CREATE INDEX IF NOT EXISTS cloud_deadline ON cloud_project(expires_at) WHERE expires_at IS NOT NULL",
    `CREATE TABLE IF NOT EXISTS cloud_grant (
      project TEXT NOT NULL REFERENCES cloud_project(project),
      organization TEXT NOT NULL,
      account TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('reader', 'builder', 'publisher', 'staff', 'admin')),
      PRIMARY KEY (project, account),
      FOREIGN KEY (organization, account) REFERENCES cloud_member ON DELETE CASCADE
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS cloud_grantee ON cloud_grant(organization, account)",
    `CREATE TRIGGER IF NOT EXISTS cloud_member_removed
      BEFORE DELETE ON cloud_member BEGIN
        UPDATE cloud_project SET revision = revision + 1 WHERE project IN (
          SELECT project FROM cloud_grant WHERE organization = OLD.organization AND account = OLD.account
        );
      END`,
    `CREATE TRIGGER IF NOT EXISTS cloud_external_member
      BEFORE INSERT ON cloud_grant BEGIN
        INSERT INTO cloud_member (organization, account, role) VALUES (NEW.organization, NEW.account, 'guest')
        ON CONFLICT DO NOTHING;
      END`,
    `CREATE VIEW IF NOT EXISTS cloud_access AS
      SELECT p.project, p.organization, m.account,
        CASE WHEN m.role IN ('owner', 'admin') THEN 'admin' ELSE g.role END AS role
      FROM cloud_project p JOIN cloud_member m USING (organization)
      LEFT JOIN cloud_grant g USING (project, organization, account)
      WHERE m.role IN ('owner', 'admin') OR g.role IS NOT NULL`,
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
    `CREATE TABLE IF NOT EXISTS cloud_transfer (
      id TEXT PRIMARY KEY,
      project TEXT NOT NULL UNIQUE REFERENCES cloud_project(project),
      revision INTEGER NOT NULL,
      organization TEXT NOT NULL,
      sender TEXT NOT NULL,
      credential TEXT REFERENCES cloud_credential(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (organization, sender) REFERENCES cloud_member ON DELETE CASCADE
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS cloud_sender ON cloud_transfer(organization, sender)",
    "CREATE INDEX IF NOT EXISTS cloud_offer_token ON cloud_transfer(credential) WHERE credential IS NOT NULL",
    `CREATE TABLE IF NOT EXISTS cloud_cleanup (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reason TEXT NOT NULL CHECK (reason IN ('claim', 'transfer', 'expire', 'stop')),
      project TEXT NOT NULL,
      revision INTEGER NOT NULL,
      organization TEXT,
      preview_id TEXT,
      hostname TEXT,
      expires_at INTEGER,
      source TEXT,
      drafts TEXT
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS cloud_retiring_project ON cloud_cleanup(project) WHERE reason <> 'claim'",
    "CREATE INDEX IF NOT EXISTS cloud_retiring_hostname ON cloud_cleanup(hostname) WHERE reason <> 'claim'",
    `CREATE TRIGGER IF NOT EXISTS cloud_member_changed
      AFTER UPDATE OF role ON cloud_member WHEN NEW.role <> OLD.role BEGIN
        DELETE FROM cloud_credential WHERE organization = OLD.organization AND account = OLD.account;
        DELETE FROM cloud_transfer WHERE organization = OLD.organization AND sender = OLD.account;
      END`,
    `CREATE TRIGGER IF NOT EXISTS cloud_grant_changed
      AFTER UPDATE OF role ON cloud_grant WHEN NEW.role <> OLD.role BEGIN
        DELETE FROM cloud_credential WHERE project = OLD.project AND account = OLD.account;
      END`,
    `CREATE TRIGGER IF NOT EXISTS cloud_grant_removed
      AFTER DELETE ON cloud_grant BEGIN
        DELETE FROM cloud_credential WHERE project = OLD.project AND account = OLD.account;
      END`,
    `CREATE TRIGGER IF NOT EXISTS cloud_project_changed
      AFTER UPDATE OF revision ON cloud_project BEGIN
        DELETE FROM cloud_transfer WHERE project = OLD.project;
      END`,
    `CREATE TRIGGER IF NOT EXISTS cloud_handoff
      AFTER UPDATE OF organization ON cloud_project WHEN OLD.organization IS NOT NEW.organization BEGIN
        DELETE FROM cloud_grant WHERE project = OLD.project;
        DELETE FROM cloud_credential WHERE project = OLD.project;
        INSERT INTO cloud_cleanup (reason, project, revision, organization, preview_id, hostname, expires_at)
        VALUES (CASE WHEN OLD.organization IS NULL THEN 'claim' ELSE 'transfer' END,
          OLD.project, OLD.revision, OLD.organization, OLD.preview_id, OLD.hostname, OLD.expires_at);
      END`,
  ];
  await db.batch(statements.map((sql) => db.prepare(sql)));
}
