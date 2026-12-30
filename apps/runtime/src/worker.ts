import type { Bound } from "./bindings.ts";
import capabilities from "./runtime-capabilities.json" with { type: "json" };
import { shell, type Host } from "./shell.ts";

/**
 * This file is one version of the Runtime, whole. A deployment puts it into the Runtime Worker's
 * script beside the version before, with an entry that takes `shell` from the newer one and names
 * both. By itself it is a Runtime Worker with one version, as on a developer's computer.
 */
export { shell };

export const { enforcesStaffScope } = capabilities;

// A static import makes every Worker initialize all modules against Cloudflare's startup CPU limit.
// The site's object is the only place that needs them.
export async function open(host: Host<Bound>) {
  const runtime = await import("./runtime.ts");
  return runtime.open(host);
}

const alone = shell<Bound>({ local: async () => ({ open, enforcesStaffScope }) });

export default alone.Entrance;
export const SiteObject = alone.SiteObject;

export { NightlyBackup } from "./backup/workflow.ts";
