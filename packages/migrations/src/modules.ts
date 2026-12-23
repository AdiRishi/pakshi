import type { D1Database } from "@cloudflare/workers-types";
import * as Effect from "effect/Effect";

type Database = Pick<D1Database, "prepare" | "batch">;

interface MigrationId {
  readonly owner: string;
  readonly id: number;
}

/** Trusted Runtime code supplies the complete sequence for each participating owner, starting at 1. */
export interface ModuleMigration extends MigrationId {
  readonly requires?: readonly MigrationId[];
  readonly statements: readonly [string, ...string[]];
  /** A row proves an installation predating the ledger already has this change. */
  readonly adoptIf?: string;
}

function key({ owner, id }: MigrationId) {
  return `${owner}:${id}`;
}

export class MigrationError extends Error {
  readonly _tag = "MigrationError";
  readonly owner: string;
  readonly id: number;

  constructor(step: MigrationId, reason: string, options?: ErrorOptions) {
    super(`Migration ${key(step)}: ${reason}`, options);
    this.owner = step.owner;
    this.id = step.id;
  }
}

export function migrationEffect<A>(run: () => Promise<A>) {
  return Effect.tryPromise({
    try: run,
    catch(error) {
      if (error instanceof MigrationError) return error;
      throw error;
    },
  });
}

function order(migrations: readonly ModuleMigration[]) {
  const steps = new Map<string, ModuleMigration>();
  for (const step of migrations) {
    if (!step.owner.trim() || !Number.isSafeInteger(step.id) || step.id < 1)
      throw new MigrationError(step, "Expected an owner and a positive integer ID.");
    if (steps.has(key(step))) throw new MigrationError(step, "Duplicate migration.");
    steps.set(key(step), step);
  }

  const visiting = new Set<string>();
  const ordered = new Map<string, { step: ModuleMigration; requires: string[] }>();
  function visit(step: ModuleMigration) {
    const name = key(step);
    if (ordered.has(name)) return;
    if (visiting.has(name)) throw new MigrationError(step, "Cyclic prerequisite.");
    visiting.add(name);
    const requires = new Set(step.requires?.map(key));
    if (step.id > 1) requires.add(key({ owner: step.owner, id: step.id - 1 }));
    for (const prerequisite of requires) {
      const dependency = steps.get(prerequisite);
      if (!dependency) throw new MigrationError(step, `Missing prerequisite ${prerequisite}.`);
      visit(dependency);
    }
    visiting.delete(name);
    ordered.set(name, { step, requires: [...requires].sort() });
  }
  for (const step of steps.values()) visit(step);
  return ordered;
}

async function checksum(step: ModuleMigration, requires: string[]) {
  const encoded = JSON.stringify([step.owner, step.id, requires, step.adoptIf, step.statements]);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(encoded));
  return new Uint8Array(bytes).toHex();
}

function verify(step: MigrationId, expected: string, recorded: string) {
  if (recorded !== expected)
    throw new MigrationError(step, "Checksum differs from the installed migration.");
}

async function apply(db: Database, step: ModuleMigration, digest: string) {
  const record = db
    .prepare("INSERT INTO module_migrations (owner,id,checksum) VALUES (?,?,?)")
    .bind(step.owner, step.id, digest);
  try {
    const legacy = step.adoptIf && db.prepare(step.adoptIf);
    if (legacy && (await legacy.first())) {
      await record.run();
      return;
    }
    // The unique history key serializes competing installs before either can replay the SQL.
    try {
      await db.batch([record, ...step.statements.map((sql) => db.prepare(sql))]);
    } catch (error) {
      // A Runtime predating the ledger can finish the change after the initial inspection.
      if (!legacy || !(await legacy.first())) throw error;
      await record.run();
    }
  } catch (cause) {
    const recorded = await db
      .prepare("SELECT checksum FROM module_migrations WHERE owner=? AND id=?")
      .bind(step.owner, step.id)
      .first<string>("checksum");
    if (recorded !== null) return verify(step, digest, recorded);
    throw new MigrationError(step, "Could not apply the change.", { cause });
  }
}

/** Verify all participating owners before the Runtime starts their initializers. */
export async function prepareModuleMigrations(
  db: Database,
  migrations: readonly ModuleMigration[],
  participatingOwners: Iterable<string> = [],
) {
  const plan = order(migrations);
  const owners = new Set(participatingOwners);
  for (const { owner } of migrations) owners.add(owner);
  if (!owners.size) return [];
  await db
    .prepare(`CREATE TABLE IF NOT EXISTS module_migrations (
    owner TEXT NOT NULL, id INTEGER NOT NULL, checksum TEXT NOT NULL, PRIMARY KEY (owner,id)
  ) STRICT`)
    .run();
  const { results } = await db
    .prepare(
      "SELECT owner,id,checksum FROM module_migrations WHERE owner IN (SELECT value FROM json_each(?))",
    )
    .bind(JSON.stringify([...owners]))
    .all<MigrationId & { checksum: string }>();
  const history = new Map(results.map((entry) => [key(entry), entry.checksum]));
  for (const entry of results) {
    if (!plan.has(key(entry)))
      throw new MigrationError(entry, "Missing from the supplied migrations.");
  }

  const pending = [];
  for (const [name, { step, requires }] of plan) {
    const recorded = history.get(name);
    const digest = await checksum(step, requires);
    if (recorded === undefined) {
      pending.push({ owner: step.owner, run: () => apply(db, step, digest) });
      continue;
    }
    verify(step, digest, recorded);
    for (const prerequisite of requires) {
      if (!history.has(prerequisite))
        throw new MigrationError(step, `Missing history for ${prerequisite}.`);
    }
  }
  return pending;
}

export async function applyModuleMigrations(db: Database, migrations: readonly ModuleMigration[]) {
  for (const change of await prepareModuleMigrations(db, migrations)) await change.run();
}
