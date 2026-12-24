import {
  authorizeProject,
  cliStaff,
  cloudError,
  initializeCloud,
  projectAccess,
} from "@repo/cloud-staff";
import {
  customHostnameSchema,
  domainChangeSchema,
  isWorkerOf,
  projectAt,
  projectSchema,
  projectSecret,
  readDomain,
  readRoute,
  releaseKey,
  servedDomains,
  setDomain,
  siteHostname,
} from "@repo/domains";
import { isModuleOperation, requestGrants } from "@repo/permissions";
import { siteCaller, type SiteNamespace, type SiteWorker } from "@repo/site-callbacks/dispatch";
import type { CallSite } from "@repo/site-callbacks/types";
import { authorize, isOperatorLink, type SiteAccess } from "@repo/staff-directory";
import { serveStudio } from "@repo/studio-assets";
import { z } from "zod";

import { accounts } from "./accounts.ts";
import { switchRoute } from "./releases.ts";

/** How the Runtime reaches the live Site Worker. It finds the live release in its database. */
interface LiveSite {
  readonly site: CallSite;
}

interface RuntimeNamespace {
  get(name: string): {
    fetch(request: Request): Promise<Response>;
    managedStaff(live: LiveSite, request: Request): Promise<Response>;
  };
}

interface Bindings {
  /** Prefixes the ID of every site that this installation owns. */
  INSTALLATION: string;
  /** Where the projects are, such as `*.sites.example`. */
  SITE_ADDRESS: string;
  /** Whoever installed Pakshi Cloud holds this. It deploys projects and invites people. */
  OPERATOR_TOKEN: string;
  PROJECT_KEY: string;
  RELEASES: R2Bucket;
  SITES: SiteNamespace<SiteWorker & Pick<Fetcher, "fetch">>;
  STAFF_DB: D1Database;
  STAFF_SECRET: string;
  STAFF_ORIGIN: string;
  RUNTIMES: RuntimeNamespace;
  /** Counts what each visitor tries before they have signed in. */
  LIMITER: RateLimit;
  /** Runs the deployments. It has the Cloudflare token and trusts this Worker. */
  DEPLOYMENTS: Pick<Fetcher, "fetch">;
  VERSION: WorkerVersionMetadata;
}

function isOperator(request: Request, token: string) {
  if (request.headers.has("Origin") || request.headers.has("Sec-Fetch-Site")) return false;
  const encoder = new TextEncoder();
  const supplied = encoder.encode(request.headers.get("Authorization") ?? "");
  const expected = encoder.encode("Bearer " + token);
  return supplied.length === expected.length && crypto.subtle.timingSafeEqual(expected, supplied);
}

const siteOrigin = (env: Bindings, project: string) =>
  "https://" + siteHostname(env.SITE_ADDRESS, project);

function staffHeaders(env: Bindings, project: string) {
  const token = projectSecret(env.PROJECT_KEY, "runtime", project);
  return new Headers({ Authorization: `Bearer ${token}` });
}

/**
 * What a module may see of a raw request. The Runtime also rejects its own credential on a
 * request that names a browser's origin, and this Worker has already checked that.
 */
function moduleHeaders(request: Request) {
  const headers = new Headers(request.headers);
  for (const name of request.headers.keys())
    if (/^(?:cookie|authorization|origin|sec-fetch-.*|x-pakshi-.*)$/u.test(name))
      headers.delete(name);
  return headers;
}

async function proxyStaff(
  request: Request,
  env: Bindings,
  project: string,
  session?: {
    id: string;
    email?: string;
    owner?: boolean;
    permissions: readonly string[];
  },
) {
  const { pathname, search } = new URL(request.url);
  const url = new URL("https://staff");
  url.pathname = pathname;
  url.search = search;
  const headers = isModuleOperation(request) ? moduleHeaders(request) : new Headers();
  for (const [name, value] of staffHeaders(env, project)) headers.set(name, value);
  if (session) {
    const grants = requestGrants(request, session.permissions);
    if (!grants) return forbidden();
    headers.set("X-Pakshi-Staff", session.id);
    if (session.email) headers.set("X-Pakshi-Email", session.email);
    if (session.owner) headers.set("X-Pakshi-Owner", "1");
    headers.set("X-Pakshi-Permissions", JSON.stringify(grants));
  }
  const route = await readRoute(env.RELEASES, project);
  if (!route) return new Response("Publish the project first.", { status: 409 });
  const forwarded = new Request(url, {
    method: request.method,
    body: request.body,
    headers,
    redirect: "manual",
  });
  return env.RUNTIMES.get(route.runtime).managedStaff(
    { site: siteCaller(env.SITES, route.site) },
    forwarded,
  );
}

/** Text, or the same text in several languages. */
const label = z.union([z.string(), z.object({ en: z.string() }).catchall(z.string())]);
const siteAccess = z.object({
  modules: z.array(z.string()),
  timeZone: z.string().optional(),
  permissions: z.array(
    z.object({ id: z.string(), label, help: label.optional(), needs: z.string().optional() }),
  ),
}) satisfies z.ZodType<SiteAccess>;

async function readSiteAccess(env: Bindings, project: string) {
  const result = await proxyStaff(new Request("https://staff/modules"), env, project);
  if (!result.ok) throw new Error("Could not load project modules");
  return siteAccess.parse(await result.json());
}

async function staff(
  request: Request,
  env: Bindings,
  project: string,
  path: string,
  operator: boolean,
) {
  const url = new URL(request.url);
  if (url.origin !== env.STAFF_ORIGIN) return forbidden();
  url.pathname = path;
  const scoped = new Request(url, request);
  if (operator || isOperatorLink(path)) return forbidden();
  if (request.headers.has("Authorization"))
    return proxyStaff(scoped, env, project, await cliStaff(request, env, project));
  const studio = serveStudio(request, siteOrigin(env, project));
  if (studio) return studio;
  const result = await authorize(scoped, {
    db: env.STAFF_DB,
    secret: z.string().min(32).parse(env.STAFF_SECRET),
    project,
    trusted: false,
    hasAccess: projectAccess(env.STAFF_DB, project),
    site: () => readSiteAccess(env, project),
  });
  if (result instanceof Response) return result;
  return proxyStaff(scoped, env, project, result);
}

const forbidden = () => new Response("Forbidden", { status: 403 });
const notFound = () => new Response("Not found", { status: 404 });

const domainConflict = () =>
  new Response("Domain is unavailable or its assignment changed", { status: 409 });

async function domain(request: Request, bucket: R2Bucket, project: string, hostname: string) {
  if (!(await readRoute(bucket, project)))
    return new Response("Publish the project before connecting a domain", { status: 409 });
  if (request.method === "GET") {
    const claim = await readDomain(bucket, hostname);
    if (!claim) return Response.json(null);
    if (claim.state === "detached")
      return Response.json({ state: claim.state, generation: claim.generation });
    return claim.project === project ? Response.json(claim) : domainConflict();
  }
  const change = domainChangeSchema.safeParse(await request.json().catch(() => null));
  if (!change.success || change.data.hostname !== hostname)
    return new Response("Invalid domain change", { status: 400 });
  const claim = await setDomain(bucket, project, change.data);
  return claim ? Response.json(claim) : domainConflict();
}

/** What a deployment asks a Runtime. The rest of its API reads and changes the site's data. */
const deploymentPaths = new Set([
  "/initialize",
  "/schema/prepare",
  "/schema/begin",
  "/schema/confirm",
  "/schema/cancel",
  "/workflow-catalogue/activate",
]);

/** Passes one of the deployment's requests on to a Runtime, which may have no visitors yet. */
async function reachRuntime(request: Request, env: Bindings, project: string, rest: string[]) {
  const [name = "", ...path] = rest;
  const url = new URL("https://staff");
  url.pathname = path.join("/");
  if (!isWorkerOf(project, "runtime", name) || !deploymentPaths.has(url.pathname))
    return forbidden();
  url.search = new URL(request.url).search;
  const headers = staffHeaders(env, project);
  for (const header of ["X-Pakshi-Version", "X-Pakshi-Given"]) {
    const value = request.headers.get(header);
    if (value !== null) headers.set(header, value);
  }
  const { method, body } = request;
  return env.RUNTIMES.get(name).fetch(new Request(url, { method, body, headers }));
}

const deployments = (env: Bindings, project: string) => `${env.STAFF_ORIGIN}/${project}`;

/** Passes a build or a rollback on to the release service, which answers with each step. */
async function deploy(request: Request, env: Bindings) {
  const { pathname } = new URL(request.url);
  const [, project] = /^\/cloud\/projects\/([^/]+)\/deployments$/u.exec(pathname) ?? [];
  if (project === undefined || request.method !== "POST") return;
  await authorizeProject(request, env, project, "publish");
  return env.DEPLOYMENTS.fetch(deployments(env, project), { method: "POST", body: request.body });
}

/** What a developer reads of the live site, each with a permission of its own. */
async function readLive(request: Request, env: Bindings) {
  const { pathname } = new URL(request.url);
  const [, project, detail] = /^\/cloud\/projects\/([^/]+)\/(build|status)$/u.exec(pathname) ?? [];
  if (project === undefined || request.method !== "GET") return;
  await authorizeProject(request, env, project, detail === "build" ? "source.read" : "diagnose");
  const route = await readRoute(env.RELEASES, project);
  const deployment =
    detail === "status"
      ? await (await env.DEPLOYMENTS.fetch(deployments(env, project))).json()
      : null;
  if (!route)
    return deployment
      ? Response.json({ problems: [], deployment })
      : new Response("Deploy the project first.", { status: 409 });
  if (detail === "build") {
    const build = await env.RELEASES.get(releaseKey(project, "builds/" + route.buildId));
    if (!build) throw new Error(`The live build of ${project} is missing.`);
    return new Response(build.body, { headers: { "Content-Type": "application/octet-stream" } });
  }
  // Without a member's session, the messages name what to change in the deployment.
  const health = new Request("https://staff/api/jobs/health", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "null",
  });
  const answer = await proxyStaff(health, env, project);
  if (!answer.ok) throw new Error(`The Runtime of ${project} could not report its health.`);
  return Response.json({ problems: await answer.json(), deployment });
}

async function isRegistered(db: D1Database, project: string) {
  const found = await db
    .prepare("SELECT 1 FROM cloud_project WHERE project = ?")
    .bind(project)
    .first();
  return found !== null;
}

/** What only the operator of this Pakshi Cloud can do with a project. */
async function operate(
  request: Request,
  env: Bindings,
  project: string,
  [operation, ...rest]: string[],
) {
  if (!(await isRegistered(env.STAFF_DB, project)))
    return new Response(`Create ${project} with pakshi projects create first.`, { status: 404 });
  const { method } = request;
  const bucket = env.RELEASES;
  if (operation === undefined && method === "GET") {
    const route = await readRoute(bucket, project);
    return Response.json({ hostname: siteHostname(env.SITE_ADDRESS, project), route });
  }
  if (operation === "domains" && !rest.length && method === "GET")
    return Response.json(await servedDomains(bucket, project));
  if (operation === "domains" && rest.length === 1 && (method === "GET" || method === "PUT")) {
    const hostname = customHostnameSchema.safeParse(rest[0]);
    if (!hostname.success) return new Response("Invalid custom hostname", { status: 400 });
    if (projectAt(env.SITE_ADDRESS, hostname.data)) return domainConflict();
    return domain(request, bucket, project, hostname.data);
  }
  if (operation === "runtimes" && rest.length > 1 && method === "POST")
    return reachRuntime(request, env, project, rest);
  if (operation === "route" && !rest.length && method === "PUT")
    return switchRoute(request, {
      bucket,
      project,
      origin: siteOrigin(env, project),
      sites: env.SITES,
      installation: env.INSTALLATION,
    });
  return notFound();
}

/** Requests that anyone can send, and that check a password or save something. */
const opensAccess =
  /^\/(?:cloud\/auth\/(?:device|session|accept|password)|projects\/[^/]+\/staff\/(?:session|password|invitations\/accept|password-resets\/complete))$/u;

async function handle(request: Request, env: Bindings) {
  const { pathname } = new URL(request.url);
  if (/^(?:POST|PUT)$/u.test(request.method) && opensAccess.test(pathname)) {
    const address = request.headers.get("CF-Connecting-IP") ?? "";
    const { success } = await env.LIMITER.limit({ key: `${env.INSTALLATION}:sign-in:${address}` });
    if (!success)
      return new Response("Too many attempts. Wait a minute and try again.", {
        status: 429,
        headers: { "Retry-After": "60" },
      });
  }
  const operator = isOperator(request, env.OPERATOR_TOKEN);
  const [, resource, project = "", ...rest] = pathname.split("/");
  if (resource === "cloud") {
    if (operator && pathname === "/cloud/initialize" && request.method === "POST") {
      await initializeCloud(env.STAFF_DB);
      return new Response(env.VERSION.id);
    }
    const response = await accounts(request, env, operator, (name) => readSiteAccess(env, name));
    return response ?? (await readLive(request, env)) ?? (await deploy(request, env)) ?? notFound();
  }
  if (resource !== "projects" || !projectSchema.safeParse(project).success) return notFound();
  if (rest[0] === "staff") {
    return staff(request, env, project, "/" + rest.slice(1).join("/"), operator);
  }
  if (operator) return operate(request, env, project, rest);
  return new Response("Unauthorized", { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
}

export default {
  async fetch(request: Request, env) {
    try {
      const result = await handle(request, env).catch(cloudError);
      const output = new Response(result.body, result);
      if (!output.headers.has("Cache-Control")) output.headers.set("Cache-Control", "no-store");
      return output;
    } catch {
      return new Response("Control API unavailable", { status: 503 });
    }
  },
} satisfies ExportedHandler<Bindings>;
