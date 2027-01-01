import type { DurableObjectNamespace } from "@cloudflare/workers-types";
import { type BackupAction, copyNight, type Night, siteObjectName } from "@repo/definition/hosting";
import { dayOf } from "@repo/definition/time";
import { type WorkflowEvent, WorkflowEntrypoint, type WorkflowStep } from "cloudflare:workers";

interface Bound {
  readonly OBJECT: DurableObjectNamespace;
}

export function sendBackup({ OBJECT }: Bound, night: Night, action: BackupAction) {
  // SAFETY: The shell gives the bound SiteObject this method in every version.
  const site = OBJECT.getByName(siteObjectName) as DurableObjectStub & {
    backup(night: Night, action: BackupAction): Promise<number>;
  };
  return site.backup(night, action);
}

export class NightlyBackup extends WorkflowEntrypoint<Bound> {
  override run({ timestamp, instanceId }: WorkflowEvent<unknown>, step: WorkflowStep) {
    const night = { day: dayOf(timestamp.getTime(), "UTC"), id: instanceId };
    return copyNight((name, action) => step.do(name, () => sendBackup(this.env, night, action)));
  }
}
