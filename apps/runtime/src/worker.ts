import type { Bound } from "./bindings.ts";
import { open } from "./runtime.ts";
import { shell } from "./shell.ts";

/**
 * This file is one version of the Runtime, whole. A deployment puts it into the Runtime Worker's
 * script beside the version before, with an entry that takes `shell` from the newer one and names
 * both. By itself it is a Runtime Worker with one version, as on a developer's computer.
 */
export { open, shell };

const alone = shell<Bound>({ local: async () => ({ open }) });

export default alone.Entrance;
export const SiteObject = alone.SiteObject;

export { NightlyBackup } from "./backup/workflow.ts";
