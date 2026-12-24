import {
  authorizeProject,
  closeProject,
  CloudError,
  findDeleted,
  finishDeletion,
  requireAccount,
  type CloudBindings,
} from "@repo/cloud-staff";
import { routeKey, siteId } from "@repo/domains";
import { workflowInstanceId } from "@repo/workflow-protocol";
import { z } from "zod";

interface Bindings extends CloudBindings {
  INSTALLATION: string;
  RELEASES: R2Bucket;
  WORKFLOWS: Pick<Workflow, "deleteBatch">;
  DEPLOYMENTS: Pick<Fetcher, "fetch">;
}

/**
 * Names whoever may delete the project. Once it's deleted, only they can ask how far that is.
 * Everybody else gets the same answer as before, so nobody learns that it existed.
 */
async function deleter(request: Request, env: Bindings, project: string, operator: boolean) {
  if (operator) {
    const known = env.STAFF_DB.prepare("SELECT 1 FROM cloud_project WHERE project = ?");
    if (!(await known.bind(project).first()))
      throw new CloudError(404, `There is no project ${project}.`);
    return { by: "operator", finished: (await findDeleted(env.STAFF_DB, project))?.finished };
  }
  try {
    const { account } = await authorizeProject(request, env, project, "manage");
    return { by: account, finished: false };
  } catch (refusal) {
    const deleted = await findDeleted(env.STAFF_DB, project);
    const session = deleted && (await requireAccount(request, env).catch(() => null));
    if (!session || session.account !== deleted.by) throw refusal;
    return deleted;
  }
}

/** Has the release service delete a project. It answers with each step, and goes on by itself. */
export async function requestDeletion(request: Request, env: Bindings, operator: boolean) {
  const { pathname } = new URL(request.url);
  const [, project] = /^\/cloud\/projects\/([^/]+)\/deletion$/u.exec(pathname) ?? [];
  if (project === undefined || request.method !== "POST") return;
  const { by, finished } = await deleter(request, env, project, operator);
  if (finished) return new Response(JSON.stringify({ result: { project } }) + "\n");
  return env.DEPLOYMENTS.fetch(`${env.STAFF_ORIGIN}/${project}/deletion`, {
    method: "POST",
    body: JSON.stringify({ by }),
  });
}

const closeSchema = z.strictObject({ by: z.string() });
const runsSchema = z.array(z.uuid()).min(1).max(100);

/**
 * The steps of a deletion that the release service leaves to the control Worker. Once a project is
 * deleted, nothing else can be done with it.
 */
export async function closing(
  request: Request,
  env: Bindings,
  project: string,
  operation: string | undefined,
) {
  const { method } = request;
  const { RELEASES, STAFF_DB, WORKFLOWS } = env;
  if (operation === undefined && method === "DELETE") {
    const { by } = closeSchema.parse(await request.json());
    await closeProject(STAFF_DB, project, by);
    // Visitors, Studio, webhooks, jobs and schedules all follow this record.
    await RELEASES.delete(routeKey(project));
    return new Response(null, { status: 204 });
  }
  if (!(await findDeleted(STAFF_DB, project))) return;
  if (operation === "domains" && method !== "PUT") return;
  if (operation === "runs" && method === "DELETE") {
    const environment = siteId(env.INSTALLATION, project);
    const runs = runsSchema.parse(await request.json());
    const { errors } = await WORKFLOWS.deleteBatch(
      runs.map((id) => workflowInstanceId({ environment, id })),
    );
    const failed = errors.filter(({ message }) => !message.includes("not_found"));
    if (failed.length) throw new Error(`Could not delete ${failed.length} workflow runs.`);
    return new Response(null, { status: 204 });
  }
  if (operation === "deletion" && method === "POST") {
    // A switch that was under way at the start could have written it again.
    await RELEASES.delete(routeKey(project));
    await finishDeletion(STAFF_DB, project);
    return new Response(null, { status: 204 });
  }
  // A deployment takes this as an answer, and doesn't ask again.
  return new Response(`${project} was deleted.`, { status: 409 });
}
