import type { Bindings } from "./bindings.ts";
import { visit } from "./visitors.ts";

export { Backups, NightlyBackup } from "./backups.ts";
export { Deployers } from "./deployers.ts";
export { PreviewToRuntime, ToCandidate, ToRuntime, ToSite } from "./between.ts";
export { Email } from "./email.ts";
export { Usage } from "./usage.ts";
export { ProjectWorkflow, Workflows } from "./workflows.ts";

/** Stands between visitors and projects, and between the two Workers of a project. */
export default {
  fetch: visit,
} satisfies ExportedHandler<Bindings>;
