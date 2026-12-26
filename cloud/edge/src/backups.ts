import { type BackupAction, copyNight, type Night } from "@repo/definition/hosting";
import {
  WorkerEntrypoint,
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";

import type { Bindings } from "./bindings.ts";
import type { ProjectProps } from "./names.ts";
import { runtimeOf } from "./project-workers.ts";

export class Backups extends WorkerEntrypoint<Bindings, ProjectProps> {
  async create() {
    await this.env.BACKUPS.create({ params: { project: this.ctx.props.project } });
  }
}

interface BackupRuntime {
  backup(night: Night, action: BackupAction): Promise<number>;
}

/** Dispatch namespace Workers can't host Workflows. Each step reaches only the bound project. */
export class NightlyBackup extends WorkflowEntrypoint<Bindings, ProjectProps> {
  override run(
    { timestamp, instanceId, payload: { project } }: WorkflowEvent<ProjectProps>,
    step: WorkflowStep,
  ) {
    const night = { day: timestamp.toISOString().slice(0, 10), id: instanceId };
    return copyNight((name, action) =>
      step.do(name, () => {
        // SAFETY: Every project's Runtime exports this method on its default entrypoint.
        const runtime = runtimeOf(this.env, project, { backup: true }) as Fetcher & BackupRuntime;
        return runtime.backup(night, action);
      }),
    );
  }
}
