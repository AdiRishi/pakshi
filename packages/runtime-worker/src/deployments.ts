import { HealthProblem } from "@repo/studio-contract";
import * as Schema from "effect/Schema";

export async function initializeReleases(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS runtime_releases (
      id TEXT PRIMARY KEY, config TEXT NOT NULL, ran INTEGER NOT NULL DEFAULT 0,
      settled INTEGER NOT NULL DEFAULT 0, problems TEXT
    ) STRICT`),
    db.prepare(`CREATE TABLE IF NOT EXISTS runtime_deployments (
      version TEXT PRIMARY KEY, number INTEGER NOT NULL, release TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'cancelled'))
    ) STRICT`),
    // A standalone host lists the site's hostnames here.
    db.prepare(`CREATE TABLE IF NOT EXISTS runtime_addresses (
      origin TEXT PRIMARY KEY, main INTEGER NOT NULL
    ) STRICT`),
  ]);
}

/**
 * A managed host keeps its own deployments, so the Runtime notes each release that it finds live.
 * Returns false for one that was never prepared, which only a new Runtime can have.
 */
export async function markRan(db: D1Database, release: string) {
  const { meta } = await db
    .prepare("UPDATE runtime_releases SET ran=1 WHERE id=?")
    .bind(release)
    .run();
  return meta.changes > 0;
}

/**
 * Notes that the modules have settled this release, now live. The data suits no other one from
 * here, so if this comes late, the next check settles the release that has replaced it.
 */
export function markSettled(db: D1Database, release: string) {
  return db
    .prepare("UPDATE runtime_releases SET settled=(id=?), problems=NULL")
    .bind(release)
    .run();
}

const Problems = Schema.fromJsonString(Schema.Array(HealthProblem));
const encodeProblems = Schema.encodeSync(Problems);
const decodeProblems = Schema.decodeSync(Problems);

/** Keeps why this release could not settle. Every minute tries again, so the same text is not saved twice. */
export function saveProblems(db: D1Database, release: string, problems: typeof Problems.Type) {
  return db
    .prepare(`UPDATE runtime_releases SET problems=?2
      WHERE id=?1 AND settled=0 AND problems IS NOT ?2`)
    .bind(release, encodeProblems(problems))
    .run();
}

export async function readProblems(db: D1Database, release: string) {
  const saved = await db
    .prepare("SELECT problems FROM runtime_releases WHERE id=?")
    .bind(release)
    .first<string | null>("problems");
  return saved ? decodeProblems(saved) : [];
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

/** The address that payments return to and that links in email use. */
export function mainAddress(db: D1Database) {
  return db.prepare("SELECT origin FROM runtime_addresses WHERE main=1").first<string>("origin");
}

export async function servesSite(db: D1Database, origin: string) {
  return (
    (await db.prepare("SELECT 1 FROM runtime_addresses WHERE origin=?").bind(origin).first()) !==
    null
  );
}
