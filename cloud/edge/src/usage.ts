import type { EmailWindows } from "@repo/cloud-contract/limits";
import { day, minute } from "@repo/definition/time";
import { DurableObject } from "cloudflare:workers";

import type { Bindings } from "./bindings.ts";
import { isForgottenRun } from "./errors.ts";
import { directory, isPreviewName, previewIdOf } from "./names.ts";
import { previewIsOpen } from "./project-workers.ts";
import type { ProjectRun } from "./workflows.ts";

interface Count {
  readonly amount: number;
  readonly until: number;
}

type Start =
  | ProjectRun
  | (Omit<ProjectRun, "payload"> & { restart: WorkflowInstanceRestartOptions });
type Run = {
  id: string;
  token: string | null;
  state: "waiting" | "starting" | "running" | "restarted" | "ending";
  request: string | null;
};

/** Preview names use 35 characters. The separator and the SDK's 64 hex digits fill the 100 allowed. */
export const runIdOf = (project: string, id: string) => `${project}_${id}`;

export const ended: ReadonlySet<InstanceStatus["status"]> = new Set([
  "complete",
  "errored",
  "terminated",
]);
const mostWaiting = 2_000;
const batch = 50;

type Services = Pick<Bindings, "DIRECTORY" | "BUILDS" | "WORKFLOW_USAGE"> & {
  readonly WORKFLOWS: {
    get(id: string): Promise<Pick<WorkflowInstance, "status" | "restart">>;
    createBatch(batch: WorkflowBatchCreateOptions<ProjectRun>): Promise<WorkflowBatchCreateResult>;
  };
};

/** One project's run IDs and deferred work. Its previews have a separate shared object. */
export class Usage extends DurableObject<Services> {
  #hasTables = false;
  readonly #busy = new Set<string>();

  get #sql() {
    const { sql } = this.ctx.storage;
    if (!this.#hasTables) {
      sql.exec("CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY)");
      if (sql.exec("PRAGMA table_info(runs)").toArray().length === 1) {
        sql.exec("ALTER TABLE runs ADD COLUMN token TEXT");
        sql.exec("ALTER TABLE runs ADD COLUMN state TEXT NOT NULL DEFAULT 'running'");
        sql.exec("ALTER TABLE runs ADD COLUMN request TEXT");
      }
      this.#hasTables = true;
    }
    return sql;
  }

  emailWindows(): EmailWindows {
    const windows: EmailWindows = {};
    for (const purpose of ["notice", "letter", "code"] as const) {
      const count = this.ctx.storage.kv.get<Count>("emails " + purpose);
      if (count) windows[purpose] = count;
    }
    return windows;
  }

  #run(id: string) {
    return this.#sql.exec<Run>("SELECT * FROM runs WHERE id = ?", id).toArray()[0];
  }

  restarted(id: string) {
    return this.#run(id)?.state === "restarted";
  }

  async submit(request: Start) {
    const { project, id: local, previewOf } = request;
    const id = runIdOf(project, local);
    if (!/^[a-zA-Z0-9_-]{1,64}$/u.test(local)) throw new Error("Invalid workflow ID.");
    if (isPreviewName(project) && (!previewOf || !(await previewIsOpen(this.env, project))))
      throw new Error("This preview has ended.");
    const known = this.#run(id);
    if (known && "restart" in request) {
      if (known.state === "ending") await this.#release(known);
      if (known.state === "running" || known.state === "restarted") await this.#check(known);
      if (this.#run(id)) throw new Error("The workflow restart is still pending or active.");
    }
    if (this.#run(id)) return [];
    if (
      this.#sql
        .exec<{ n: number }>("SELECT count(*) AS n FROM runs WHERE request IS NOT NULL")
        .one().n >= mostWaiting
    )
      throw new Error("Too many workflows are waiting. Try again after a run finishes.");
    this.#sql.exec(
      "INSERT INTO runs (id, state, request) VALUES (?, 'waiting', ?)",
      id,
      JSON.stringify(request),
    );
    await this.#wake(minute);
    // New arrivals give the oldest waiting request in this pool first use of reopened capacity.
    const first = this.#next();
    const errors = first ? await this.#start(first) : [];
    // Studio clears the failed job only when the provider confirms the restart.
    if ("restart" in request && !this.restarted(id))
      throw new Error(
        "The workflow restart has not been confirmed. Check its status before retrying.",
      );
    return first === id ? errors : [];
  }

  #next() {
    const waiting = this.#sql.exec<{ id: string }>(
      "SELECT id FROM runs WHERE state = 'waiting' ORDER BY rowid",
    );
    for (const { id } of waiting) if (!this.#busy.has(id)) return id;
  }

  async #start(id: string) {
    if (this.#busy.has(id)) return [];
    this.#busy.add(id);
    try {
      const run = this.#run(id);
      if (run?.state !== "waiting" || !run.request) return [];
      const request: Start = JSON.parse(run.request);
      const { project, previewOf } = request;
      if (run.token) await this.env.WORKFLOW_USAGE.end(run.token);
      const gone = previewOf
        ? !(await previewIsOpen(this.env, project))
        : (await this.env.DIRECTORY.get(directory.gone(project))) !== null;
      if (gone) {
        this.#sql.exec("DELETE FROM runs WHERE id = ?", id);
        return [];
      }
      const send = await this.#prepare(id, request);
      if (!send) return [];
      const token = crypto.randomUUID();
      this.#sql.exec("UPDATE runs SET token = ? WHERE id = ?", token, id);
      const previous = this.ctx.storage.kv.get<Count>("workflows");
      const existing = this.#sql
        .exec<{ n: number }>(
          "SELECT count(*) AS n FROM runs WHERE token IS NULL AND state = 'running'",
        )
        .one().n;
      const decision = await this.env.WORKFLOW_USAGE.start({
        token,
        project: previewOf ?? project,
        previewId: previewOf ? previewIdOf(project) : null,
        restart: "restart" in request,
        existing,
        ...(previous && { previous }),
      });
      if (decision !== "start") {
        this.#sql.exec("UPDATE runs SET token = NULL WHERE id = ?", id);
        return [];
      }
      // From this write until the provider confirms the outcome, only a lookup by ID can free the slot.
      this.#sql.exec("UPDATE runs SET state = 'starting' WHERE id = ?", id);
      const result = await send();
      if (result?.errors.length) {
        await this.#check({ id, token, state: "starting", request: null });
        return result.errors.map(({ code, message }) => ({ code, message }));
      }
      this.#running(id, token, "restart" in request);
      return [];
    } catch {
      // Admission failures stay queued. A lost provider reply stays charged until reconciliation.
      return [];
    } finally {
      this.#busy.delete(id);
    }
  }

  async #prepare(id: string, request: Start) {
    if (!("restart" in request))
      return () => this.env.WORKFLOWS.createBatch({ instances: [{ id, params: request }] });
    try {
      const instance = await this.env.WORKFLOWS.get(id);
      return () => instance.restart(request.restart);
    } catch (error) {
      if (error instanceof Error && isForgottenRun(error))
        this.#sql.exec("DELETE FROM runs WHERE id = ?", id);
      return null;
    }
  }

  #running(id: string, token: string | null, restart: boolean) {
    this.#sql.exec(
      "UPDATE runs SET state = ?, request = NULL WHERE id = ? AND token IS ? AND state = 'starting'",
      restart ? "restarted" : "running",
      id,
      token,
    );
  }

  async endRun(id: string) {
    const run = this.#run(id);
    if (!run || run.state === "waiting") return;
    await this.#release(run).catch(() => this.#wake(minute));
  }

  async #release({ id, token }: Run) {
    this.#sql.exec(
      "UPDATE runs SET state = 'ending', request = NULL WHERE id = ? AND token IS ?",
      id,
      token,
    );
    if (token) await this.env.WORKFLOW_USAGE.end(token);
    this.#sql.exec("DELETE FROM runs WHERE id = ? AND token IS ?", id, token);
  }

  async #check(run: Run) {
    const { id, token } = run;
    let status: InstanceStatus["status"] | "missing";
    try {
      status = (await (await this.env.WORKFLOWS.get(id)).status()).status;
    } catch (error) {
      if (!(error instanceof Error && isForgottenRun(error))) return;
      status = "missing";
    }
    const restart = run.request !== null && "restart" in JSON.parse(run.request);
    if (status === "missing" && run.state === "starting" && !restart && run.request) {
      this.#sql.exec(
        "UPDATE runs SET state = 'waiting' WHERE id = ? AND token IS ? AND state = 'starting'",
        id,
        token,
      );
    } else if (status === "missing" || ended.has(status)) await this.#release(run);
    else if (status !== "unknown" && run.state === "starting") this.#running(id, token, restart);
  }

  async #wake(delay: number) {
    const { storage } = this.ctx;
    const next = Date.now() + delay;
    if (((await storage.getAlarm()) ?? Infinity) > next) await storage.setAlarm(next);
  }

  override async alarm() {
    const { storage } = this.ctx;
    const now = Date.now();
    for (const [what, { until }] of storage.kv.list<Count>())
      if (until <= now) storage.kv.delete(what);
    const read = (where: string) =>
      this.#sql.exec<Run>("SELECT * FROM runs WHERE " + where + " LIMIT ?", batch).toArray();
    const uncertain = read("state IN ('ending','starting') ORDER BY rowid");
    const waiting = read("state = 'waiting' ORDER BY rowid");
    const active = read("state IN ('running','restarted') ORDER BY random()");
    for (const run of [...uncertain, ...active, ...waiting]) {
      if (this.#busy.has(run.id)) continue;
      if (run.state === "ending") await this.#release(run).catch(() => this.#wake(minute));
      else if (run.state !== "waiting") await this.#check(run).catch(() => this.#wake(minute));
      else await this.#start(run.id);
    }
    if (
      this.#sql
        .exec("SELECT 1 FROM runs WHERE state NOT IN ('running','restarted') LIMIT 1")
        .toArray().length
    )
      await this.#wake(minute);
    else if (
      this.#sql.exec("SELECT 1 FROM runs LIMIT 1").toArray().length ||
      [...storage.kv.list()].length
    )
      await this.#wake(day);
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
