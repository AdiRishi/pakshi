import { DurableObject } from "cloudflare:workers";

import type { Bindings } from "./bindings.ts";
import { jobSeconds, jobsAtOnce, openWorkflows } from "./limits.ts";

interface Limit {
  readonly most: number;
  readonly seconds: number;
}
interface Count {
  readonly amount: number;
  readonly until: number;
}

const day = 24 * 60 * 60_000;
/** At the limit, so many runs are looked up at once, to find those that ended without a word. */
const lookedUp = 100;
const ended: ReadonlySet<InstanceStatus["status"]> = new Set(["complete", "errored", "terminated"]);

/**
 * What one project uses, counted in one place for the whole world. Its name is the project's.
 * Cloudflare's own rate limits count for each of its locations, and one call at a time.
 */
export class Usage extends DurableObject<Bindings> {
  #hasTables = false;

  /** The object lives on after `deleteAll`, so the tables are made when somebody needs them. */
  get #sql() {
    const { sql } = this.ctx.storage;
    if (!this.#hasTables)
      sql.exec(`CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, until INTEGER NOT NULL)`);
    this.#hasTables = true;
    return sql;
  }

  /** Counts what a project gives away, or gives `false` if that is more than it may in this time. */
  async take(what: "emails" | "jobs" | "workflows", amount: number, { most, seconds }: Limit) {
    const { kv } = this.ctx.storage;
    const now = Date.now();
    const known = kv.get<Count>(what);
    const count = known && known.until > now ? known : { amount: 0, until: now + seconds * 1000 };
    if (count.amount + amount > most) return false;
    kv.put(what, { ...count, amount: count.amount + amount });
    await this.#tidyLater();
    return true;
  }

  /** Whether one more job may run now. Whoever starts it says when it has ended. */
  async startJob(id: string) {
    const now = Date.now();
    this.#sql.exec("DELETE FROM jobs WHERE until <= ?", now);
    if (this.#count("jobs") >= jobsAtOnce) return false;
    this.#sql.exec("INSERT OR REPLACE INTO jobs VALUES (?, ?)", id, now + jobSeconds * 1000);
    await this.#tidyLater();
    return true;
  }
  endJob(id: string) {
    this.#sql.exec("DELETE FROM jobs WHERE id = ?", id);
  }

  /** Counts runs of workflows as open, or gives `false` if the project has too many. */
  async openRuns(ids: readonly string[]) {
    // One that is started again while it is open is already counted.
    const after = () => this.#count("runs") + ids.filter((id) => !this.#isOpen(id)).length;
    if (after() > openWorkflows) await this.#forgetEndedRuns();
    if (after() > openWorkflows) return false;
    for (const id of ids) this.keepRun(id);
    await this.#tidyLater();
    return true;
  }
  /** For a run that goes on, also after somebody has started it again. */
  keepRun(id: string) {
    this.#sql.exec("INSERT OR IGNORE INTO runs VALUES (?)", id);
  }
  endRun(id: string) {
    this.#sql.exec("DELETE FROM runs WHERE id = ?", id);
  }

  #isOpen(id: string) {
    return this.#sql.exec("SELECT 1 FROM runs WHERE id = ?", id).toArray().length > 0;
  }
  #count(table: "runs" | "jobs") {
    return this.#sql.exec<{ count: number }>(`SELECT count(*) AS count FROM ${table}`).one().count;
  }

  /** Cloudflare can end a run without running its code to the end. */
  async #forgetEndedRuns() {
    const some = this.#sql
      .exec<{ id: string }>("SELECT id FROM runs ORDER BY random() LIMIT ?", lookedUp)
      .toArray();
    await Promise.all(
      some.map(async ({ id }) => {
        try {
          const run = await this.env.WORKFLOWS.get(id);
          if (ended.has((await run.status()).status)) this.endRun(id);
        } catch (error) {
          // Cloudflare forgets a run some days after it has ended.
          if (String(error).includes("not_found")) this.endRun(id);
        }
      }),
    );
  }

  async #tidyLater() {
    const { storage } = this.ctx;
    if ((await storage.getAlarm()) === null) await storage.setAlarm(Date.now() + day);
  }
  /** A deleted project leaves nothing behind. */
  override async alarm() {
    const { storage } = this.ctx;
    const now = Date.now();
    for (const [what, { until }] of storage.kv.list<Count>())
      if (until <= now) storage.kv.delete(what);
    if (this.#count("runs")) await this.#forgetEndedRuns();
    if (this.#count("runs") || [...storage.kv.list()].length) await this.#tidyLater();
    else {
      this.#hasTables = false;
      await storage.deleteAll();
    }
  }
}

export interface Counting {
  readonly USAGE: Pick<DurableObjectNamespace<Usage>, "getByName">;
}
export const usageOf = ({ USAGE }: Counting, project: string) => USAGE.getByName(project);
