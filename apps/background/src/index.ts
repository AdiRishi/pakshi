import { controlConfigSchema, type ControlConfig } from "@repo/cloud-contract";
import { staffCheck, type StaffCheck } from "@repo/cloud-staff";
import { deployedProjects, projectOf, readRoute } from "@repo/domains";
import { consumeJobs, queueOwner, type JobMessage, type QueuedJob } from "@repo/jobs";
import { siteCaller, type SiteNamespace } from "@repo/site-callbacks/dispatch";
import type { CallSite } from "@repo/site-callbacks/types";

/** How the Runtime reaches the live Site Worker. It finds the live release in its database. */
interface LiveSite {
  readonly site: CallSite;
}

/** Asks one project's Runtime to do the work that its clock says is due. */
interface Check {
  readonly project: string;
}

interface Bindings {
  /** Prefixes the ID of every site that this installation owns. */
  INSTALLATION: string;
  CONTROL: ControlConfig;
  CLOUD_ACCOUNTS?: boolean;
  STAFF_DB: D1Database;
  ROUTES: R2Bucket;
  CHECKS: Pick<Queue<Check>, "sendBatch">;
  SITES: SiteNamespace;
  RUNTIMES: {
    get(name: string): {
      managedWebhook(live: LiveSite, request: Request): Promise<Response>;
      managedJob(live: LiveSite, job: QueuedJob, allows: StaffCheck): Promise<boolean>;
      drain(): Promise<void>;
    };
  };
}

/**
 * Passes a module's public address on to the live release, which only answers the webhooks its
 * modules declare. The sender has no account here, so the module verifies the request itself.
 */
async function webhook(request: Request, env: Bindings) {
  const url = new URL(request.url);
  const [, project = "", ...path] = url.pathname.split("/");
  const route = path[0] === "webhooks" ? await readRoute(env.ROUTES, project) : null;
  if (!route) return new Response("Not found", { status: 404 });
  url.pathname = path.join("/");
  return env.RUNTIMES.get(route.runtime).managedWebhook(
    { site: siteCaller(env.SITES, route.site) },
    new Request(url, request),
  );
}

/** Each project has queues of its own, so their names say whose jobs these are. */
async function runJobs(batch: MessageBatch<JobMessage>, env: Bindings) {
  const project = projectOf(env.INSTALLATION, queueOwner(batch.queue));
  const { projects } = controlConfigSchema.parse(env.CONTROL);
  const target = projects.find((entry) => entry.project === project);
  await consumeJobs(batch, async (job) => {
    const route = await readRoute(env.ROUTES, project);
    if (!route || !target) return false;
    return env.RUNTIMES.get(route.runtime).managedJob(
      { site: siteCaller(env.SITES, route.site) },
      job,
      staffCheck(env, target),
    );
  });
}

const checkTime = 30_000;

/**
 * Starts every check at once, and waits for none longer than that. One that fails is not repeated,
 * because the next one comes within a minute.
 */
async function runChecks({ messages }: MessageBatch<Check>, env: Bindings) {
  async function check(project: string) {
    const route = await readRoute(env.ROUTES, project);
    if (!route) return;
    const late = scheduler.wait(checkTime).then(() => {
      throw new Error("It took too long.");
    });
    await Promise.race([env.RUNTIMES.get(route.runtime).drain(), late]);
  }
  await Promise.all(
    messages.map(({ body: { project } }) =>
      check(project).catch((error) => console.error(`The check of ${project}: ${String(error)}`)),
    ),
  );
}

type Batch = MessageBatch<JobMessage> | MessageBatch<Check>;

const isChecks = (batch: Batch, { INSTALLATION }: Bindings): batch is MessageBatch<Check> =>
  batch.queue === INSTALLATION + "-checks";

export default {
  fetch: webhook,
  async scheduled(_event: ScheduledController, { ROUTES, CHECKS }: Bindings) {
    for await (const projects of deployedProjects(ROUTES))
      await CHECKS.sendBatch(projects.map((project) => ({ body: { project } })));
  },
  queue: (batch: Batch, env: Bindings) =>
    isChecks(batch, env) ? runChecks(batch, env) : runJobs(batch, env),
};
