import type { Bindings } from "./bindings.ts";
import { tick } from "./clock.ts";
import { deliverAll, type ProjectMessage } from "./jobs.ts";
import { visit } from "./visitors.ts";

export { Deployers } from "./deployers.ts";
export { PreviewToRuntime, ToCandidate, ToRuntime, ToSite } from "./between.ts";
export { Email } from "./email.ts";
export { JobQueue } from "./jobs.ts";
export { Usage } from "./usage.ts";
export { ProjectWorkflow, Workflows } from "./workflows.ts";

/** Stands between visitors and projects, and between the two Workers of a project. */
export default {
  fetch: visit,
  queue: deliverAll,
  scheduled: (_, env) => tick(env),
} satisfies ExportedHandler<Bindings, ProjectMessage>;
