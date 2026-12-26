import type { DurableObjectNamespace } from "@cloudflare/workers-types";
import { type BackupAction, copyNight, type Night, siteObjectName } from "@repo/definition/hosting";
import { type WorkflowEvent, WorkflowEntrypoint, type WorkflowStep } from "cloudflare:workers";

interface Bound {
  readonly OBJECT: DurableObjectNamespace;
}

export function sendBackup({ OBJECT }: Bound, night: Night, action: BackupAction) {
  // Only the Runtime has this binding. Its object class is created by the versioned shell.
  const site = OBJECT.getByName(siteObjectName) as DurableObjectStub & {
    backup(night: Night, action: BackupAction): Promise<number>;
  };
  return site.backup(night, action);
}

export class NightlyBackup extends WorkflowEntrypoint<Bound> {
  override run({ timestamp, instanceId }: WorkflowEvent<unknown>, step: WorkflowStep) {
    const night = { day: timestamp.toISOString().slice(0, 10), id: instanceId };
    return copyNight((name, action) => step.do(name, () => sendBackup(this.env, night, action)));
  }
}
