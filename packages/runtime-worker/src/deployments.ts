import { HealthProblem } from "@repo/studio-contract";
import * as Schema from "effect/Schema";

export async function initializeReleases(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS runtime_releases (
      id TEXT PRIMARY KEY, config TEXT NOT NULL, ran INTEGER NOT NULL DEFAULT 0,
      again INTEGER NOT NULL DEFAULT 0, settled INTEGER NOT NULL DEFAULT 0, problems TEXT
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
 * A managed host keeps its own deployments, so the Runtime numbers each release that it finds live.
 * An earlier definition that was deployed again gets a new number, but a rollback keeps the old one.
 * Returns false for one that was never prepared, which only a new Runtime can have.
 */
export async function markRan(db: D1Database, release: string) {
  const { meta } = await db
    .prepare(`UPDATE runtime_releases SET again = 0, ran = CASE WHEN ran = 0 OR again = 1
      THEN (SELECT max(ran) + 1 FROM runtime_releases) ELSE ran END WHERE id=?`)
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

/**
 * Whether a release may hide stored values, and the saved configurations whose values have to stay
 * in view even then. One that visitors have never seen may hide none. A rollback to an earlier one
 * may hide any. Any other keeps what the live release shows. After a rollback, it also keeps what
 * the releases between the two show, because one of them may have removed it.
 *
 * `again` is true for a deployment, and not a rollback, of a definition older than the live one.
 */
export async function mayHide(
  db: D1Database,
  { release, live, rollback }: { release: string; live: string | undefined; rollback: boolean },
) {
  const order = await db
    .prepare(`SELECT ran, coalesce((SELECT ran FROM runtime_releases WHERE id=?2), 0) AS live,
      EXISTS (SELECT 1 FROM runtime_deployments WHERE release=?1 AND status='active') AS deployed
      FROM runtime_releases WHERE id=?1`)
    .bind(release, live ?? null)
    .first<{ ran: number; live: number; deployed: number }>();
  if (!order?.ran && !order?.deployed) return { hides: false, kept: [], again: false };
  if (rollback && order.ran <= order.live) return { hides: true, kept: [], again: false };
  const { results } = await db
    .prepare("SELECT config FROM runtime_releases WHERE ran BETWEEN ?1 AND max(?1, ?2 - 1)")
    .bind(order.live, order.ran)
    .all<{ config: string }>();
  return {
    hides: order.live > 0,
    kept: results.map(({ config }) => config),
    again: order.ran < order.live,
  };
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
