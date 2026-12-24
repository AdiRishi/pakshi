import { projectAt, readDomain, readRoute } from "@repo/domains";
import { dispatchSite, type SiteNamespace } from "@repo/site-callbacks/dispatch";

interface Bindings {
  /** Where the projects are, such as `*.sites.example`. */
  SITE_ADDRESS: string;
  ROUTES: R2Bucket;
  SITES: SiteNamespace<Pick<Fetcher, "fetch">>;
}

const reject = (status: number) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store" } });

function redirect(request: Request, hostname: string) {
  const url = new URL(request.url);
  url.protocol = "https:";
  url.host = hostname;
  return Response.redirect(url.href, 307);
}

async function visit(request: Request, { SITE_ADDRESS, ROUTES, SITES }: Bindings) {
  const { hostname } = new URL(request.url);
  let project = projectAt(SITE_ADDRESS, hostname);
  if (!project) {
    const claim = await readDomain(ROUTES, hostname);
    if (claim?.state !== "active") return reject(404);
    if (claim.primary) return redirect(request, claim.primary.hostname);
    project = claim.project;
  }
  const route = await readRoute(ROUTES, project);
  if (!route) return reject(404);
  const response = await dispatchSite(SITES, route.site).fetch(request);
  if (response.headers.has("Cache-Control")) return response;
  // A cache between the visitor and Cloudflare must not share a page that the site forgot to mark.
  const marked = new Response(response.body, response);
  marked.headers.set("Cache-Control", "private, no-cache");
  return marked;
}

export default {
  async fetch(request: Request, env) {
    try {
      return await visit(request, env);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return reject(503);
    }
  },
} satisfies ExportedHandler<Bindings>;
