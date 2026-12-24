import type { Json, ModuleBinding, ModuleCall } from "@repo/protocol";
import { z } from "zod";

import {
  environmentSchema,
  MissingWorkflowBinding,
  terminalStatuses,
  revisionSchema,
  workflowRunSchema,
  type WorkflowHost,
  type WorkflowRevision,
  type WorkflowRun,
  type WorkflowSignal,
  type WorkflowStatus,
} from "./protocol.ts";

interface Options {
  readonly db: D1Database;
  readonly environment: string;
  readonly host: WorkflowHost;
  /** SDK contracts this Runtime still answers. */
  readonly sdks: ReadonlySet<string>;
  /** Connects a run to the release it started with. */
  readonly connect: (release: string | undefined) => ModuleBinding;
}

export interface WorkflowStart {
  readonly name: string;
  readonly key: string;
  readonly input: Json;
}

export interface WorkflowReport extends WorkflowRun {
  readonly key: string;
  readonly startedAt: number;
  readonly status: "pending" | WorkflowStatus;
  readonly output?: Json;
  readonly issue:
    | "host_unavailable"
    | "signal_pending"
    | "output_too_large"
    | "sdk_unavailable"
    | "binding_unavailable"
    | null;
}

export interface WorkflowField {
  readonly name: string;
  readonly kind: "text" | "number" | "boolean";
}

export interface WorkflowDetail extends WorkflowReport {
  readonly signals: readonly { readonly type: string; readonly delivered: boolean }[];
  /** Signals sent to any run of this workflow, with the fields of an earlier payload. */
  readonly knownSignals: readonly {
    readonly type: string;
    /** Null unless the payload was an object of plain values. */
    readonly fields: readonly WorkflowField[] | null;
  }[];
}

export interface WorkflowQuery {
  readonly state?: "open" | "ended";
  readonly before?: string;
}

export interface WorkflowList {
  /** The workflows of the active release, with the fields of an earlier input. */
  readonly workflows: readonly {
    readonly name: string;
    /** Null before the first start, or unless that input was an object of plain values. */
    readonly fields: readonly WorkflowField[] | null;
  }[];
  /** Up to 50 runs, newest first. */
  readonly runs: readonly WorkflowReport[];
}

export class InvalidWorkflow extends Error {}
export class WorkflowConflict extends Error {}
export class WorkflowInUse extends Error {}
export class WorkflowUnavailable extends Error {
  constructor() {
    super("The workflow run is unavailable in this environment.");
  }
}

interface StoredRun extends Omit<WorkflowReport, "status"> {
  readonly input: string;
  readonly status: WorkflowReport["status"] | "deleted";
}

const startSchema = z.strictObject({
  name: revisionSchema.shape.name,
  key: z.string().min(1).max(512),
  input: z.json(),
});
const querySchema = z.strictObject({
  state: z.enum(["open", "ended"]).optional(),
  before: z.uuidv4().optional(),
});
const plainFields = z.record(
  z.string(),
  z.union([
    z.string().transform(() => "text" as const),
    z.number().transform(() => "number" as const),
    z.boolean().transform(() => "boolean" as const),
  ]),
);

/** Describes a saved value without revealing its contents. */
function describeFields(json: string): WorkflowField[] | null {
  const { data } = plainFields.safeParse(JSON.parse(json));
  return data ? Object.entries(data).map(([name, kind]) => ({ name, kind })) : null;
}

const signalSchema = z.strictObject({
  type: z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,99}$/u),
  payload: z.json(),
});

function encode(value: Json) {
  const text = JSON.stringify(value, (_key, item: Json) =>
    item instanceof Object && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );
  if (new TextEncoder().encode(text).length > 1024 * 1024)
    throw new InvalidWorkflow("Workflow data exceeds the 1 MiB event limit.");
  return text;
}

/** What is left of a run that staff deleted, so that its reference cannot start another. */
const deleted = "deleted";
const open = `status NOT IN ('${[...terminalStatuses, deleted].join("', '")}')`;
const kept = `status <> '${deleted}'`;
const matches = `environment = ? AND id = ? AND name = ? AND revision = ? AND sdk = ? AND ${open}`;
const columns =
  "environment, id, name, business_key AS key, revision, sdk, status, issue, started_at AS startedAt";

export function makeWorkflowRuns({ db, host, environment, sdks, connect }: Options) {
  environmentSchema.parse(environment);

  async function initialize() {
    await db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS workflow_catalogue (
        environment TEXT PRIMARY KEY, active TEXT NOT NULL, deployment INTEGER NOT NULL DEFAULT 0,
        release TEXT
      ) STRICT`),
      db.prepare(`CREATE TABLE IF NOT EXISTS workflow_runs (
        environment TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, business_key TEXT NOT NULL,
        revision TEXT NOT NULL, sdk TEXT NOT NULL, input TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', issue TEXT, checked_at INTEGER NOT NULL DEFAULT 0,
        started_at INTEGER NOT NULL, release TEXT, PRIMARY KEY (environment, id), UNIQUE (environment, name, business_key)
      ) STRICT`),
      db.prepare(`CREATE INDEX IF NOT EXISTS workflow_recovery
        ON workflow_runs (environment, checked_at) WHERE ${open}`),
      db.prepare(`CREATE TABLE IF NOT EXISTS workflow_outputs (
        environment TEXT NOT NULL, run_id TEXT NOT NULL, output TEXT NOT NULL,
        PRIMARY KEY (environment, run_id),
        FOREIGN KEY (environment, run_id) REFERENCES workflow_runs (environment, id)
      ) STRICT`),
      db.prepare(`CREATE TABLE IF NOT EXISTS workflow_signals (
        environment TEXT NOT NULL, run_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL,
        sent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (environment, run_id, type),
        FOREIGN KEY (environment, run_id) REFERENCES workflow_runs (environment, id)
      ) STRICT`),
    ]);
  }

  async function activate(
    active: readonly WorkflowRevision[],
    retained: readonly WorkflowRevision[] = [],
    { deployment, release }: { deployment?: number; release?: string | undefined } = {},
  ) {
    if (new Set(active.map((r) => r.name)).size !== active.length) {
      throw new InvalidWorkflow("Select one active revision per workflow.");
    }
    const supported = z.array(revisionSchema).parse([...active, ...retained]);
    for (const pin of supported) {
      if (!sdks.has(pin.sdk)) throw new InvalidWorkflow(`Unsupported workflow SDK: ${pin.sdk}.`);
    }

    // A concurrent start must either pin the new revision or block retirement of the old one.
    const result = await db
      .prepare(`INSERT INTO workflow_catalogue (environment, active, deployment, release)
      SELECT ?1, ?2, coalesce(?4, 0), ?5 WHERE NOT EXISTS (
        SELECT 1 FROM workflow_runs r WHERE r.environment = ?1 AND ${open} AND NOT EXISTS (
          SELECT 1 FROM json_each(?3) pin
          WHERE pin.value ->> 'name' = r.name AND pin.value ->> 'revision' = r.revision
            AND pin.value ->> 'sdk' = r.sdk
        )
      ) ON CONFLICT (environment) DO UPDATE SET active = excluded.active,
        deployment = excluded.deployment, release = excluded.release
      WHERE (?4 IS NULL AND deployment = 0) OR excluded.deployment > deployment
         OR (excluded.deployment = deployment AND excluded.active = active)`)
      .bind(
        environment,
        JSON.stringify(active),
        JSON.stringify(supported),
        deployment ?? null,
        release ?? null,
      )
      .run();
    if (!result.meta.changes)
      throw new WorkflowInUse("Keep the code and SDK of each open workflow.");
  }

  async function selection() {
    const current = await db
      .prepare("SELECT deployment, active FROM workflow_catalogue WHERE environment = ?")
      .bind(environment)
      .first<{ deployment: number; active: string }>();
    return {
      environment,
      deployment: current?.deployment ?? 0,
      active: current ? z.array(revisionSchema).parse(JSON.parse(current.active)) : [],
    };
  }

  async function requiredRevisions() {
    const { results } = await db
      .prepare(`SELECT DISTINCT name, revision, sdk FROM workflow_runs
        WHERE environment = ? AND ${open} ORDER BY name, revision, sdk`)
      .bind(environment)
      .all<WorkflowRevision>();
    return results;
  }

  function read(id: string) {
    return db
      .prepare(`SELECT ${columns} FROM workflow_runs
        WHERE environment = ? AND id = ? AND ${kept}`)
      .bind(environment, id)
      .first<WorkflowReport>();
  }

  async function pendingSignals(
    run: WorkflowRun,
    mode: "recover" | "inspect",
  ): Promise<WorkflowReport["issue"]> {
    const limit = mode === "recover" ? 10 : 0;
    const pending = await db
      .prepare(`SELECT type, payload FROM workflow_signals
        WHERE environment = ? AND run_id = ? AND sent = 0 ORDER BY rowid LIMIT ?`)
      .bind(environment, run.id, limit + 1)
      .all<{ type: string; payload: string }>();
    for (const { type, payload } of pending.results.slice(0, limit)) {
      try {
        await host.send(run, { type, payload: JSON.parse(payload) });
      } catch {
        return "signal_pending";
      }
      await db
        .prepare(`UPDATE workflow_signals SET sent = 1
          WHERE environment = ? AND run_id = ? AND type = ?`)
        .bind(environment, run.id, type)
        .run();
    }
    return pending.results.length > limit ? "signal_pending" : null;
  }

  /** `null` if staff deleted the run in the meantime. */
  async function refresh(
    report: WorkflowReport,
    mode: "recover" | "inspect",
  ): Promise<WorkflowReport | null> {
    if (terminalStatuses.has(report.status) || (mode === "inspect" && report.status === "pending"))
      return report;
    const { id, name, revision, sdk } = report;
    const run = { environment, id, name, revision, sdk };
    let status = report.status;
    let output: string | undefined;
    let issue: WorkflowReport["issue"] = null;
    if (!sdks.has(sdk)) {
      issue = "sdk_unavailable";
    } else {
      try {
        if (status === "pending") {
          await host.create(run);
          status = "queued";
        }
        const progress = await host.status(run);
        status = progress.status;
        if (status === "complete" && progress.output !== undefined)
          output = encode(progress.output);
      } catch (error) {
        if (error instanceof InvalidWorkflow) issue = "output_too_large";
        else if (error instanceof MissingWorkflowBinding) issue = "binding_unavailable";
        else issue = "host_unavailable";
      }
      if (!issue && !terminalStatuses.has(status)) issue = await pendingSignals(run, mode);
    }
    if (output !== undefined)
      await db
        .prepare(`INSERT OR IGNORE INTO workflow_outputs (environment, run_id, output)
      SELECT environment, id, ?3 FROM workflow_runs
      WHERE environment = ?1 AND id = ?2 AND ${open}`)
        .bind(environment, id, output)
        .run();
    const updated = await db
      .prepare(`UPDATE workflow_runs SET
      status = CASE WHEN ?1 = 'pending' THEN status ELSE ?1 END, issue = ?2, checked_at = coalesce(?3, checked_at)
      WHERE environment = ?4 AND id = ?5 AND ${open} RETURNING ${columns}`)
      .bind(status, issue, mode === "recover" ? Date.now() : null, environment, id)
      .first<WorkflowReport>();
    return updated ?? (await read(id));
  }

  /** The catalogue pins the code and the release together, so a run never mixes two releases. */
  async function start(request: WorkflowStart, deployment?: number) {
    const { name, key, input } = startSchema.parse(request);
    const value = encode(input);
    const [, found] = await db.batch<StoredRun>([
      db
        .prepare(`INSERT INTO workflow_runs (environment, id, name, business_key, revision, sdk, input, started_at, release)
        SELECT ?1, ?2, ?3, ?4, pin.value ->> 'revision', pin.value ->> 'sdk', ?5, ?7, release
        FROM workflow_catalogue, json_each(active) pin
        WHERE environment = ?1 AND pin.value ->> 'name' = ?3 AND (?6 IS NULL OR deployment = ?6)
        ON CONFLICT (environment, name, business_key) DO NOTHING`)
        .bind(environment, crypto.randomUUID(), name, key, value, deployment ?? null, Date.now()),
      db
        .prepare(`SELECT ${columns}, input FROM workflow_runs
        WHERE environment = ? AND name = ? AND business_key = ?`)
        .bind(environment, name, key),
    ]);
    const existing = found?.results[0];
    if (!existing) {
      if (deployment !== undefined && (await selection()).deployment !== deployment)
        throw new WorkflowConflict("The active release is changing. Retry this start.");
      throw new WorkflowUnavailable();
    }
    const { input: saved, status, ...report } = existing;
    if (status === deleted)
      throw new WorkflowConflict(
        "Staff deleted the run with this reference. Choose another reference.",
      );
    if (saved !== value) throw new WorkflowConflict("The workflow key has a different input.");
    const run = await refresh({ ...report, status }, "recover");
    if (!run) throw new WorkflowUnavailable();
    return run;
  }

  async function signal(id: string, event: WorkflowSignal) {
    const { type, payload } = signalSchema.parse(event);
    const value = encode(payload);
    const [, found] = await db.batch<{ payload: string }>([
      db
        .prepare(`INSERT INTO workflow_signals (environment, run_id, type, payload)
        SELECT ?1, ?2, ?3, ?4 FROM workflow_runs WHERE environment = ?1 AND id = ?2 AND ${open}
        ON CONFLICT (environment, run_id, type) DO NOTHING`)
        .bind(environment, id, type, value),
      db
        .prepare(`SELECT payload FROM workflow_signals
        WHERE environment = ? AND run_id = ? AND type = ?`)
        .bind(environment, id, type),
    ]);
    const stored = found?.results[0];
    if (stored && stored.payload !== value)
      throw new WorkflowConflict("The signal already has a different payload.");
    const report = await read(id);
    return report && refresh(report, "recover");
  }

  // A completed run shows that the site accepted its fields, so it is the better example.
  async function list(query: WorkflowQuery = {}): Promise<WorkflowList> {
    const { state, before } = querySchema.parse(query);
    const { active } = await selection();
    const [runs, inputs] = await Promise.all([
      db
        .prepare(`SELECT ${columns} FROM workflow_runs
        WHERE environment = ?1 AND ${kept} AND (?2 IS NULL OR (${open}) = ?2)
          AND (?3 IS NULL OR rowid < (SELECT rowid FROM workflow_runs
            WHERE environment = ?1 AND id = ?3))
        ORDER BY rowid DESC LIMIT 50`)
        .bind(environment, state ? Number(state === "open") : null, before ?? null)
        .all<WorkflowReport>(),
      db
        .prepare(`SELECT name, input FROM (
          SELECT name, input, row_number() OVER (PARTITION BY name
            ORDER BY status = 'complete' DESC, rowid DESC) AS choice
          FROM workflow_runs WHERE environment = ?1 AND ${kept}
            AND name IN (SELECT value FROM json_each(?2))) WHERE choice = 1`)
        .bind(environment, JSON.stringify(active.map(({ name }) => name)))
        .all<{ name: string; input: string }>(),
    ]);
    const latest = new Map(inputs.results.map(({ name, input }) => [name, input]));
    return {
      workflows: active.map(({ name }) => {
        const input = latest.get(name);
        return { name, fields: input === undefined ? null : describeFields(input) };
      }),
      runs: runs.results,
    };
  }

  async function signalHistory({ id, name }: WorkflowReport) {
    const [sent, known] = await Promise.all([
      db
        .prepare(`SELECT type, sent FROM workflow_signals
        WHERE environment = ? AND run_id = ? ORDER BY rowid`)
        .bind(environment, id)
        .all<{ type: string; sent: number }>(),
      db
        .prepare(`SELECT type, payload FROM (
          SELECT s.type, s.payload, s.rowid AS position, row_number() OVER (PARTITION BY s.type
            ORDER BY r.status = 'complete' DESC, s.rowid DESC) AS choice
          FROM workflow_signals s JOIN workflow_runs r
            ON r.environment = s.environment AND r.id = s.run_id
          WHERE s.environment = ?1 AND r.name = ?2)
        WHERE choice = 1 ORDER BY position DESC LIMIT 20`)
        .bind(environment, name)
        .all<{ type: string; payload: string }>(),
    ]);
    return {
      signals: sent.results.map((entry) => ({ type: entry.type, delivered: entry.sent === 1 })),
      knownSignals: known.results.map(({ type, payload }) => ({
        type,
        fields: describeFields(payload),
      })),
    };
  }

  async function inspect(id: string): Promise<WorkflowDetail | null> {
    const report = await read(id);
    if (!report) return null;
    const current = await refresh(report, "inspect");
    if (!current) return null;
    const latest = { ...current, ...(await signalHistory(report)) };
    if (latest.status !== "complete") return latest;
    const saved = await db
      .prepare("SELECT output FROM workflow_outputs WHERE environment = ? AND run_id = ?")
      .bind(environment, id)
      .first<{ output: string }>();
    return saved ? { ...latest, output: z.json().parse(JSON.parse(saved.output)) } : latest;
  }

  /** Deletes an ended run. `false` if there is none. */
  async function remove(id: string) {
    const report = await read(id);
    const run = report && (await refresh(report, "inspect"));
    if (!run) return false;
    const { status, name, revision, sdk } = run;
    if (!terminalStatuses.has(status))
      throw new WorkflowConflict("This run has not ended. Only an ended run can be deleted.");
    try {
      await host.delete({ environment, id, name, revision, sdk });
    } catch (error) {
      // Without the binding nobody can reach the instance, and Cloudflare deletes it in time.
      if (!(error instanceof MissingWorkflowBinding)) throw error;
    }
    await db.batch([
      db
        .prepare("DELETE FROM workflow_outputs WHERE environment = ? AND run_id = ?")
        .bind(environment, id),
      db
        .prepare("DELETE FROM workflow_signals WHERE environment = ? AND run_id = ?")
        .bind(environment, id),
      db
        .prepare(`UPDATE workflow_runs SET status = '${deleted}', input = 'null', issue = NULL
          WHERE environment = ? AND id = ?`)
        .bind(environment, id),
    ]);
    return true;
  }

  async function recover(limit = 10) {
    const { results } = await db
      .prepare(`SELECT ${columns} FROM workflow_runs
      WHERE environment = ? AND ${open} ORDER BY checked_at, rowid LIMIT ?`)
      .bind(environment, z.int().min(1).max(100).parse(limit))
      .all<WorkflowReport>();
    for (const report of results) await refresh(report, "recover");
  }

  function authorize(run: WorkflowRun) {
    const pin = workflowRunSchema.parse(run);
    if (!sdks.has(pin.sdk) || pin.environment !== environment) throw new WorkflowUnavailable();
    return [environment, pin.id, pin.name, pin.revision, pin.sdk];
  }

  async function workflowInput(run: WorkflowRun): Promise<Json> {
    const params = authorize(run);
    // Execution itself confirms creation even if the create response never arrives.
    const accepted = await db
      .prepare(`UPDATE workflow_runs SET status = 'running'
      WHERE ${matches} RETURNING input`)
      .bind(...params)
      .first<{ input: string }>();
    if (!accepted) throw new WorkflowUnavailable();
    return z.json().parse(JSON.parse(accepted.input));
  }

  async function connection(run: WorkflowRun) {
    const accepted = await db
      .prepare(`SELECT release FROM workflow_runs WHERE ${matches}`)
      .bind(...authorize(run))
      .first<{ release: string | null }>();
    if (!accepted) throw new WorkflowUnavailable();
    return connect(accepted.release ?? undefined);
  }

  async function workflowInvoke(run: WorkflowRun, { module, operation, input }: ModuleCall) {
    return (await connection(run)).invoke({ module, operation, input });
  }

  async function workflowRequest(run: WorkflowRun, module: string, request: Request) {
    return (await connection(run)).request(module, request);
  }

  return {
    initialize,
    activate,
    requiredRevisions,
    selection,
    start,
    signal,
    list,
    inspect,
    remove,
    recover,
    workflowInput,
    workflowInvoke,
    workflowRequest,
  };
}
