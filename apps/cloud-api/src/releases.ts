import type { Project } from "@repo/cloud-contract";
import { isWorkerOf, pairSchema, routeKey, routeSchema, siteId } from "@repo/domains";
import { dispatchSite, type SiteWorker } from "@repo/site-callbacks/dispatch";

export async function release(bucket: R2Bucket, target: Project) {
  const key = routeKey(target.hostname);
  const object = await bucket.get(key);
  if (!object) return { route: null, key, onlyIf: new Headers({ "If-None-Match": "*" }) };
  const route = routeSchema.parse(await object.json());
  if (
    route.hostname !== target.hostname ||
    route.project !== target.project ||
    route.environment !== target.environment ||
    route.owner !== target.owner
  ) {
    throw new Error("The saved route belongs to a different project or owner.");
  }
  return { route, key, onlyIf: { etagMatches: object.etag } };
}

export interface SiteNamespace {
  get(...args: Parameters<DispatchNamespace["get"]>): SiteWorker & {
    fetch(request: Request): Promise<Response>;
  };
}

/** Whether the site shows a page, and says that this build reaches this Runtime. */
async function ready(sites: SiteNamespace, { hostname }: Project, site: string, expected: string) {
  const worker = dispatchSite(sites, site);
  const visit = (path: string) =>
    worker.fetch(new Request(`https://${hostname}${path}`, { redirect: "manual" }));
  const response = await visit("/api/ready");
  if (response.status !== 200 || !response.body) return false;
  // The site could answer without end.
  let answer = "";
  const decoder = new TextDecoder();
  for await (const chunk of response.body) {
    answer += decoder.decode(chunk, { stream: true });
    if (answer.length > expected.length) return false;
  }
  if (answer !== expected) return false;
  const page = await visit("/");
  await page.body?.cancel();
  return page.status === 200;
}

/** One write gives visitors, staff and background work the new pair. */
export async function switchRoute(
  request: Request,
  {
    bucket,
    target,
    actor,
    sites,
    installation,
  }: {
    bucket: R2Bucket;
    target: Project;
    actor: string;
    sites: SiteNamespace;
    installation: string;
  },
) {
  const input = pairSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response("Invalid release", { status: 400 });
  const { buildId, deployment, site, runtime } = input.data;
  // The site's own code answers the check below, so that can't show whose Workers these are.
  if (!isWorkerOf(target.project, "site", site) || !isWorkerOf(target.project, "runtime", runtime))
    return new Response("These Workers belong to another project.", { status: 403 });
  const { route, key, onlyIf } = await release(bucket, target);
  if (route && route.site === site && route.runtime === runtime) return Response.json(route);
  // A slow deployment can send this after a newer one has finished.
  if (route && route.deployment >= deployment)
    return new Response("A newer deployment is live.", { status: 409 });
  const expected = [buildId, siteId(installation, target), runtime].join(":");
  if (!(await ready(sites, target, site, expected)))
    return new Response("The new site does not answer yet.", { status: 503 });
  const { project, environment, hostname, owner, accessDigest, expiresAt } = target;
  const next = routeSchema.parse({
    ...input.data,
    project,
    environment,
    hostname,
    owner,
    accessDigest,
    ...(expiresAt !== undefined && { expiresAt }),
    activatedBy: actor,
  });
  const saved = await bucket.put(key, JSON.stringify(next), { onlyIf });
  return saved
    ? Response.json(next)
    : new Response("Another deployment changed the site. Try again.", { status: 503 });
}
