export async function initializeReleases(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS runtime_releases (
      id TEXT PRIMARY KEY, config TEXT NOT NULL
    ) STRICT`),
    db.prepare(`CREATE TABLE IF NOT EXISTS runtime_deployments (
      version TEXT PRIMARY KEY, number INTEGER NOT NULL, release TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'cancelled'))
    ) STRICT`),
  ]);
}

interface Deployment {
  readonly release: string;
  readonly number: number;
  readonly status: "active" | "pending";
}

export function currentDeployment(db: D1Database, activeOnly = false) {
  return db
    .prepare(`SELECT release,number,status FROM runtime_deployments
      WHERE ${activeOnly ? "status='active'" : "status<>'cancelled'"}
      ORDER BY number DESC LIMIT 1`)
    .first<Deployment>();
}
