export async function initializeReleases(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS runtime_releases (
      id TEXT PRIMARY KEY, config TEXT NOT NULL, ran INTEGER NOT NULL DEFAULT 0,
      settled INTEGER NOT NULL DEFAULT 0
    ) STRICT`),
    db.prepare(`CREATE TABLE IF NOT EXISTS runtime_deployments (
      version TEXT PRIMARY KEY, number INTEGER NOT NULL, release TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'cancelled'))
    ) STRICT`),
  ]);
}

/** A managed host keeps its own deployments, so the Runtime notes each release that it finds live. */
export function markRan(db: D1Database, release: string) {
  return db.prepare("UPDATE runtime_releases SET ran=1 WHERE id=?").bind(release).run();
}

/**
 * Notes that the modules have settled this release, now live. The data suits no other one from
 * here, so if this comes late, the next check settles the release that has replaced it.
 */
export function markSettled(db: D1Database, release: string) {
  return db.prepare("UPDATE runtime_releases SET settled=(id=?)").bind(release).run();
}

/** Whether visitors have ever seen this release. One that was only prepared does not count. */
export async function hasRun(db: D1Database, release: string) {
  const found = await db
    .prepare(`SELECT 1 FROM runtime_releases WHERE id=?1 AND ran=1
      UNION ALL SELECT 1 FROM runtime_deployments WHERE release=?1 AND status='active' LIMIT 1`)
    .bind(release)
    .first();
  return found !== null;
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
