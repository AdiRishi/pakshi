import { isWorkerOf, pairSchema, routeKey, routeSchema, siteId } from "@repo/domains";
import { dispatchSite, type SiteNamespace } from "@repo/site-callbacks/dispatch";

type Sites = SiteNamespace<Pick<Fetcher, "fetch">>;

/** Whether the site shows a page, and says that this build reaches this Runtime. */
async function ready(sites: Sites, origin: string, site: string, expected: string) {
  const worker = dispatchSite(sites, site);
  const visit = (path: string) => worker.fetch(new Request(origin + path, { redirect: "manual" }));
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
    project,
    origin,
    sites,
    installation,
  }: {
    bucket: R2Bucket;
    project: string;
    /** The project's own address. */
    origin: string;
    sites: Sites;
    installation: string;
  },
) {
  const input = pairSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response("Invalid release", { status: 400 });
  const { buildId, deployment, site, runtime } = input.data;
  // The site's own code answers the check below, so that can't show whose Workers these are.
  if (!isWorkerOf(project, "site", site) || !isWorkerOf(project, "runtime", runtime))
    return new Response("These Workers belong to another project.", { status: 403 });
  const key = routeKey(project);
  const saved = await bucket.get(key);
  const route = saved && routeSchema.parse(await saved.json());
  if (route && route.site === site && route.runtime === runtime) return Response.json(route);
  // A slow deployment can send this after a newer one has finished.
  if (route && route.deployment >= deployment)
    return new Response("A newer deployment is live.", { status: 409 });
  const expected = [buildId, siteId(installation, project), runtime].join(":");
  if (!(await ready(sites, origin, site, expected)))
    return new Response("The new site does not answer yet.", { status: 503 });
  const next = { ...input.data, project };
  const onlyIf = saved ? { etagMatches: saved.etag } : new Headers({ "If-None-Match": "*" });
  const written = await bucket.put(key, JSON.stringify(next), { onlyIf });
  return written
    ? Response.json(next)
    : new Response("Another deployment changed the site. Try again.", { status: 503 });
}
