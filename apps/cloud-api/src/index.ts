import { deploymentHeader } from "@repo/cloud-contract";
import {
  authorizeProject,
  cliStaff,
  cloudError,
  initializeCloud,
  projectAccess,
} from "@repo/cloud-staff";
import {
  customHostnameSchema,
  isWorkerOf,
  projectAt,
  projectSchema,
  projectSecret,
  readRoute,
  releaseKey,
  siteHostname,
} from "@repo/domains";
import { isModuleOperation, requestGrants } from "@repo/permissions";
import { customDomains } from "@repo/projects";
import { siteCaller, type SiteNamespace, type SiteWorker } from "@repo/site-callbacks/dispatch";
import type { CallSite } from "@repo/site-callbacks/types";
import { authorize, directory, isOperatorLink, type SiteAccess } from "@repo/staff-directory";
import { serveStudio } from "@repo/studio-assets";
import { z } from "zod";

import { accounts } from "./accounts.ts";
import { closing, requestDeletion } from "./deletion.ts";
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
  /** Runs the workflows of every project. */
  WORKFLOWS: Pick<Workflow, "deleteBatch">;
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
    z.object({
      id: z.string(),
      label,
      help: label.optional(),
      needs: z.string().optional(),
      includes: z.array(z.string()).optional(),
    }),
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

/** What the release service does for a project, each with the permission that it takes. */
const services = [
  [/^POST deployments$/u, "publish"],
  [/^GET (?:inspection|domains)$/u, "diagnose"],
  [/^POST domains$/u, "manage"],
  [/^(?:GET backup\/(?:mode|tables|files|file)|POST backup\/database)$/u, "manage"],
] as const;

/** Passes a request on to the release service, which holds the access to Cloudflare. */
async function forward(request: Request, env: Bindings) {
  const { method, body } = request;
  const { pathname, search } = new URL(request.url);
  const [, project, path] = /^\/cloud\/projects\/([^/]+)\/(.+)$/u.exec(pathname) ?? [];
  const scope = services.find(([pattern]) => pattern.test(`${method} ${path}`))?.[1];
  if (project === undefined || !scope) return;
  // The operator can let go of a domain when nobody of the project is left to do it.
  if (path !== "domains" || !isOperator(request, env.OPERATOR_TOKEN))
    await authorizeProject(request, env, project, scope);
  const url = `${env.STAFF_ORIGIN}/${project}/${path}${search}`;
  const response = await env.DEPLOYMENTS.fetch(url, { method, body });
  if (path !== "backup/database") return response;
  // The CLI has the live build already, and this tells it whether the data is from the same one.
  const route = await readRoute(env.RELEASES, project);
  const answer = new Response(response.body, response);
  answer.headers.set(deploymentHeader, String(route?.deployment));
  return answer;
}

/** The project's database has no staff, because the accounts of all projects are together here. */
async function readStaff(request: Request, env: Bindings) {
  const { pathname } = new URL(request.url);
  const [, project] = /^\/cloud\/projects\/([^/]+)\/backup\/staff$/u.exec(pathname) ?? [];
  if (project === undefined || request.method !== "GET") return;
  await authorizeProject(request, env, project, "manage");
  const { members } = await directory(env.STAFF_DB, project).team();
  return Response.json(
    members.map(({ name, email, owner, permissions }) => ({ name, email, owner, permissions })),
  );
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
      ? await (await env.DEPLOYMENTS.fetch(`${env.STAFF_ORIGIN}/${project}`)).json()
      : null;
  if (!route)
    return deployment
      ? Response.json({ problems: [], deployment })
      : new Response("Deploy the project first.", { status: 409 });
  if (detail === "build") {
    const build = await env.RELEASES.get(releaseKey(project, "builds/" + route.buildId));
    if (!build) throw new Error(`The live build of ${project} is missing.`);
    return new Response(build.body, {
      headers: {
        "Content-Type": "application/octet-stream",
        [deploymentHeader]: String(route.deployment),
      },
    });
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
  const deletion = await closing(request, env, project, operation);
  if (deletion) return deletion;
  if (operation === undefined && method === "GET") {
    const route = await readRoute(bucket, project);
    return Response.json({ hostname: siteHostname(env.SITE_ADDRESS, project), route });
  }
  if (operation === "domains") {
    const domains = customDomains(env.STAFF_DB, bucket);
    if (!rest.length && method === "GET") return Response.json(await domains.list(project));
    const hostname = customHostnameSchema.safeParse(rest.join("/"));
    if (!hostname.success || projectAt(env.SITE_ADDRESS, hostname.data))
      return new Response("This is not a customer's own domain.", { status: 400 });
    if (method === "PUT")
      return (await domains.claim(project, hostname.data))
        ? new Response(null, { status: 204 })
        : new Response(`Another project has ${hostname.data}. Detach it there first.`, {
            status: 409,
          });
    if (method === "DELETE") {
      await domains.release(project, hostname.data);
      return new Response(null, { status: 204 });
    }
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
    return (
      response ??
      (await readLive(request, env)) ??
      (await readStaff(request, env)) ??
      (await requestDeletion(request, env, operator)) ??
      (await forward(request, env)) ??
      notFound()
    );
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
