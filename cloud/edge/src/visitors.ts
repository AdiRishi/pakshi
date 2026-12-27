import { refuseProjectName, studioSuffix } from "@repo/cloud-contract/project-name";
import { deployerFileOf, deployPath } from "@repo/definition/hosting";

import type { Bindings } from "./bindings.ts";
import { isMissing } from "./errors.ts";
import { directory, isPreviewName, previewExpiry, previewFolder } from "./names.ts";
import { runtimeOf, siteOf } from "./project-workers.ts";

type Addresses = Pick<
  Bindings,
  "BUILDS" | "INSTALLATION" | "SITES" | "PREVIEWS" | "RUNTIMES" | "DIRECTORY" | "SITES_DOMAIN"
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

async function askSite(
  request: Request,
  env: Addresses,
  where: "SITES" | "PREVIEWS",
  name: string | null,
) {
  if (name === null) return null;
  try {
    return await siteOf(env, where, name).fetch(request);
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
async function showPreview(request: Request, env: Addresses, name: string, studio: boolean) {
  // The engine prepares the database before it publishes either address.
  const { pathname } = new URL(request.url);
  if (studio && (pathname.startsWith(deployPath + "/") || pathname.startsWith("/simulation/"))) {
    const key = /^Bearer (.+)$/u.exec(request.headers.get("Authorization") ?? "")?.[1];
    const file = key && (await deployerFileOf(key, ["everything"], Date.now()));
    if (!file || !(await env.BUILDS.head(previewFolder(name) + file))) return null;
    return runtimeOf(env, name).fetch(request);
  }
  const expiry = await env.BUILDS.get(previewExpiry(name));
  if (!expiry || !(Number(await expiry.text()) > Date.now())) return null;
  const answer = studio
    ? await runtimeOf(env, name).fetch(request)
    : await askSite(request, env, "PREVIEWS", name);
  if (!answer) return null;
  const shown = new Response(answer.body, answer);
  shown.headers.set("Cache-Control", "private, no-store");
  shown.headers.set("X-Robots-Tag", "noindex");
  shown.headers.set("Referrer-Policy", "same-origin");
  return shown;
}

// KV can itself return the old project for 30 seconds, leaving 30 of the minute for this isolate.
const seconds = 30;
const domains = new Map<string, { project: string; until: number }>();

async function projectAt({ DIRECTORY, INSTALLATION }: Addresses, hostname: string) {
  const key = `${INSTALLATION}:${hostname}`;
  const known = domains.get(key);
  const now = Date.now();
  if (known && now < known.until) return known.project;
  const project = await DIRECTORY.get(directory.domain(hostname), { cacheTtl: seconds });
  if (project !== null) {
    if (domains.size >= 1024) domains.clear();
    domains.set(key, { project, until: now + seconds * 1000 });
  }
  return project;
}

/** Finds the Worker for an address, or gives `null`. */
async function answer(request: Request, env: Addresses) {
  const { hostname } = new URL(request.url);
  if (hostname.endsWith(`.${env.SITES_DOMAIN}`)) {
    const name = hostname.slice(0, -env.SITES_DOMAIN.length - 1);
    if (name.endsWith(studioSuffix)) {
      const project = name.slice(0, -studioSuffix.length);
      if (isPreviewName(project)) return showPreview(request, env, project, true);
      if (refuseProjectName(project)) return null;
      return runtimeOf(env, project).fetch(request);
    }
    if (isFromAnotherProject(request))
      return new Response("Another site can't send this.", { status: 403 });
    if (isPreviewName(name)) return showPreview(request, env, name, false);
    if (refuseProjectName(name)) return null;
    return askSite(request, env, "SITES", name);
  }
  return askSite(request, env, "SITES", await projectAt(env, hostname));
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
