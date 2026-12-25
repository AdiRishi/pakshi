import { refuseProjectName } from "@repo/cloud-contract/project-name";
import { deployPath } from "@repo/definition/hosting";

import type { Bindings } from "./bindings.ts";
import { candidateHeaderName, directory, isPreviewName } from "./names.ts";
import { isMissing, runtimeOf, siteOf } from "./project-workers.ts";

type Addresses = Pick<
  Bindings,
  | "SITES"
  | "PREVIEWS"
  | "RUNTIMES"
  | "RUNTIME_CANDIDATES"
  | "DIRECTORY"
  | "SITES_DOMAIN"
  | "STUDIO_DOMAIN"
>;

/** Only Cloudflare writes this part of a request. */
type Visit = Request<unknown, { readonly country?: string | undefined }>;

const changesNothing = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Every site on the sites domain is "the same site" as the others for a browser, which then sends a
 * visitor's cookies along with a form from another project's page.
 */
const isFromAnotherProject = ({ method, headers }: Request) =>
  !changesNothing.has(method) && headers.get("Sec-Fetch-Site") === "same-site";

const nameIn = (domain: string, hostname: string) => hostname.slice(0, -domain.length - 1);

function projectIn(domain: string, hostname: string) {
  const name = nameIn(domain, hostname);
  return refuseProjectName(name) === null ? name : null;
}

async function askSite(request: Request, namespace: DispatchNamespace, name: string | null) {
  if (name === null) return null;
  try {
    return await siteOf(namespace, name).fetch(request);
  } catch (error) {
    if (error instanceof Error && isMissing(error)) return null;
    // It is the customer's mistake, and their logs have it. Those of the edge are for the platform.
    return new Response("This site has a problem. Try again later.", { status: 500 });
  }
}

/**
 * The address is all that keeps others out. So whatever a build says about itself, no search engine
 * finds its preview, not even a picture there, and no other site hears where a visitor comes from.
 */
async function showPreview(request: Request, { PREVIEWS }: Addresses, name: string) {
  const answer = await askSite(request, PREVIEWS, name);
  if (!answer) return null;
  const shown = new Response(answer.body, answer);
  shown.headers.set("X-Robots-Tag", "noindex");
  shown.headers.set("Referrer-Policy", "same-origin");
  return shown;
}

/** Finds the Worker for an address, or gives `null`. */
async function answer(request: Request, env: Addresses) {
  const { hostname, pathname } = new URL(request.url);
  if (hostname.endsWith(`.${env.SITES_DOMAIN}`)) {
    if (isFromAnotherProject(request))
      return new Response("Another site can't send this.", { status: 403 });
    const name = nameIn(env.SITES_DOMAIN, hostname);
    if (isPreviewName(name)) return showPreview(request, env, name);
    return askSite(request, env.SITES, projectIn(env.SITES_DOMAIN, hostname));
  }
  if (hostname.endsWith(`.${env.STUDIO_DOMAIN}`)) {
    const project = projectIn(env.STUDIO_DOMAIN, hostname);
    if (project === null) return null;
    // The Runtime asks for a deployer's key at these addresses, also one that is only tested.
    const isCandidate =
      pathname.startsWith(`${deployPath}/`) && request.headers.has(candidateHeaderName);
    return runtimeOf(isCandidate ? env.RUNTIME_CANDIDATES : env.RUNTIMES, project).fetch(request);
  }
  return askSite(request, env.SITES, await env.DIRECTORY.get(directory.domain(hostname)));
}

/**
 * A Worker in a dispatch namespace has no `request.cf`, so the country travels as the header that
 * Cloudflare itself has for it. Whatever a visitor sends under that name is replaced.
 */
function nameCountry(request: Visit) {
  const named = new Request(request);
  const country = request.cf?.country;
  if (country) named.headers.set("CF-IPCountry", country);
  else named.headers.delete("CF-IPCountry");
  return named;
}

/** Whoever comes from outside: visitors of the sites, and staff in Studio. */
export async function visit(request: Visit, env: Addresses) {
  const nothing = () => new Response("There is no site at this address.", { status: 404 });
  try {
    return (await answer(nameCountry(request), env)) ?? nothing();
  } catch (error) {
    if (error instanceof Error && isMissing(error)) return nothing();
    throw error;
  }
}
