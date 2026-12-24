import type { Json, ModuleCall } from "@repo/protocol";
import { z } from "zod";

export const environmentSchema = z.string().regex(/^[a-z0-9_][a-z0-9_-]{0,62}$/u);

// A type alias stays assignable to JSON, which an interface is not.
export type WorkflowRevision = {
  name: string;
  revision: string;
  sdk: string;
};

export const revisionSchema = z.strictObject({
  name: z.string().min(1).max(128),
  revision: z.string().regex(/^[0-9a-f]{64}$/u),
  sdk: z.string().min(1).max(128),
}) satisfies z.ZodType<WorkflowRevision>;

export type WorkflowRun = WorkflowRevision & {
  environment: string;
  id: string;
};

/**
 * The compatibility date that Cloudflare runs workflow code with. A run keeps the code it started
 * with, so a later date has to come with a new `sdk`, and this one stays for the runs of the old.
 */
export const workflowCompatibilityDate = "2026-12-01";

export const workflowRunSchema = revisionSchema.extend({
  environment: environmentSchema,
  id: z.uuidv4(),
}) satisfies z.ZodType<WorkflowRun>;

export const workflowSelectionSchema = z.strictObject({
  deployment: z.int().positive(),
  active: z.array(revisionSchema),
});

export const workflowCatalogueSchema = workflowSelectionSchema.extend({
  environment: environmentSchema,
  deployment: z.int().nonnegative(),
  required: z.array(revisionSchema),
  bindings: z.array(revisionSchema),
});

export function sameWorkflowRevision(a: WorkflowRevision, b: WorkflowRevision) {
  return a.name === b.name && a.revision === b.revision && a.sdk === b.sdk;
}

export function workflowRevisions(entries: readonly WorkflowRevision[]) {
  return entries.map(({ name, revision, sdk }) => ({ name, revision, sdk }));
}

export interface WorkflowSignal {
  readonly type: string;
  readonly payload: Json;
}

const terminal = ["complete", "terminated", "errored", "timed_out", "missing_code"] as const;
export type WorkflowStatus =
  | "queued"
  | "running"
  | "waiting"
  | "paused"
  | (typeof terminal)[number];
/** What is left of a run that staff deleted, so that its reference cannot start another. */
export const deleted = "deleted";

/** Selects the runs that still need their code and the release they started with. */
export const openRun = `status NOT IN ('${[...terminal, deleted].join("', '")}')`;

/**
 * What an environment's Runtime must keep: the workflows that can start and the runs that are
 * open. A host reads it from the database, because the installed Runtime may not answer.
 */
export const requiredWorkflows = `SELECT pin.value ->> 'name' AS name, pin.value ->> 'revision' AS revision,
    pin.value ->> 'sdk' AS sdk, release
  FROM workflow_catalogue, json_each(active) pin WHERE environment = ?1
  UNION SELECT name, revision, sdk, release FROM workflow_runs WHERE environment = ?1 AND ${openRun}`;

export const terminalStatuses: ReadonlySet<"pending" | WorkflowStatus> = new Set(terminal);

export class MissingWorkflowBinding extends Error {}

export { workflowInstanceId } from "./identity.ts";

export const workflowCodePrefix = (environment: string) => `workflows/${environment}/`;

export function workflowCodeKey({
  environment,
  revision,
}: Pick<WorkflowRun, "environment" | "revision">) {
  return `${workflowCodePrefix(environment)}${revision}.mjs`;
}

export interface WorkflowProgress {
  readonly status: WorkflowStatus;
  readonly output?: Json;
}

export interface WorkflowHost {
  create(run: WorkflowRun): Promise<void>;
  status(run: WorkflowRun): Promise<WorkflowProgress>;
  send(run: WorkflowRun, signal: WorkflowSignal): Promise<void>;
  /** Deletes an ended run with its history. Does nothing if the host no longer has it. */
  delete(run: WorkflowRun): Promise<void>;
}

export interface ManagedWorkflowHost extends WorkflowHost {
  /** Whether the host still has the code of each revision. */
  verify(environment: string, revisions: readonly WorkflowRevision[]): Promise<boolean>;
}

export function workflowBindingName({ revision }: Pick<WorkflowRevision, "revision">) {
  return `WF_${revision}` as const;
}

export interface WorkflowRuntime {
  workflowInput(run: WorkflowRun): Promise<Json>;
  workflowInvoke(run: WorkflowRun, call: ModuleCall): Promise<Json>;
  workflowRequest(run: WorkflowRun, module: string, request: Request): Promise<Response>;
}
