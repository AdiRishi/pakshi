import { controlConfigSchema, type ControlConfig, type Project } from "@repo/cloud-contract";
import { cliStaff, cloudError, operatorGrants, projectAccess } from "@repo/cloud-staff";
import {
  customHostnameSchema,
  domainChangeSchema,
  isWorkerOf,
  projectAt,
  readDomain,
  readRoute,
  servedDomains,
  setDomain,
  siteHostname,
} from "@repo/domains";
import { isModuleOperation, requestGrants } from "@repo/permissions";
import { siteCaller, type SiteNamespace, type SiteWorker } from "@repo/site-callbacks/dispatch";
import type { CallSite } from "@repo/site-callbacks/types";
import { authorize, initializeStaff, isOperatorLink, type SiteAccess } from "@repo/staff-directory";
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
  CONTROL: ControlConfig;
  CLOUD_ACCOUNTS?: boolean;
  ACTIVATION_TOKEN: string;
  RELEASES: R2Bucket;
  SITES: SiteNamespace<SiteWorker & Pick<Fetcher, "fetch">>;
  STAFF_TOKENS: string;
  STAFF_DB: D1Database;
  STAFF_SECRET: string;
  STAFF_ORIGIN: string;
  RUNTIMES: RuntimeNamespace;
}

async function authenticate(request: Request, config: ControlConfig) {
  if (request.headers.has("Origin") || request.headers.has("Sec-Fetch-Site")) return;
  const token = /^Bearer (\S+)$/iu.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (!token) return;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return config.operators.find(({ tokenHash }) =>
    crypto.subtle.timingSafeEqual(hash, Uint8Array.fromHex(tokenHash)),
  )?.id;
}

const siteOrigin = (env: Bindings, { project }: Project) =>
  "https://" + siteHostname(env.SITE_ADDRESS, project);

function staffHeaders(env: Bindings, target: Project) {
  const tokens = z.record(z.string(), z.string().min(1)).parse(JSON.parse(env.STAFF_TOKENS));
  if (!Object.hasOwn(tokens, target.project)) throw new Error("Missing Runtime staff credential.");
  return new Headers({ Authorization: `Bearer ${tokens[target.project]}` });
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
  target: Project,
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
  for (const [name, value] of staffHeaders(env, target)) headers.set(name, value);
  if (session) {
    const grants = requestGrants(request, session.permissions);
    if (!grants) return forbidden();
    headers.set("X-Pakshi-Staff", session.id);
    if (session.email) headers.set("X-Pakshi-Email", session.email);
    if (session.owner) headers.set("X-Pakshi-Owner", "1");
    headers.set("X-Pakshi-Permissions", JSON.stringify(grants));
  }
  const route = await readRoute(env.RELEASES, target.project);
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

/** The name that the staff database knows a project by. */
const staffProject = ({ project }: Project) => "production:" + project;

async function readSiteAccess(env: Bindings, target: Project) {
  const result = await proxyStaff(new Request("https://staff/modules"), env, target);
  if (!result.ok) throw new Error("Could not load project modules");
  return siteAccess.parse(await result.json());
}

async function staff(
  request: Request,
  env: Bindings,
  target: Project,
  path: string,
  actor: string | undefined,
  role: Project["grants"][number]["role"] | "owner" | undefined,
) {
  const url = new URL(request.url);
  if (url.origin !== env.STAFF_ORIGIN) return forbidden();
  url.pathname = path;
  const scoped = new Request(url, request);
  if (!actor && request.headers.has("Authorization")) {
    return proxyStaff(scoped, env, target, await cliStaff(request, env, target.project));
  }
  const studio = serveStudio(request, siteOrigin(env, target));
  if (studio) return studio;

  const { method } = request;
  const issueLink = isOperatorLink(path);
  if (issueLink) {
    if (role !== "owner") return forbidden();
    if (path === "/password-resets" && !approvedByHost(request, env.ACTIVATION_TOKEN))
      return forbidden();
    if (method !== "POST") return notFound();
    await initializeStaff(env.STAFF_DB);
  } else if (actor && role) {
    if (role !== "owner" && role !== "staff") return forbidden();
    return proxyStaff(scoped, env, target, {
      id: "operator:" + actor,
      owner: role === "owner",
      permissions: operatorGrants(target, actor),
    });
  }
  const result = await authorize(scoped, {
    db: env.STAFF_DB,
    secret: z.string().min(32).parse(env.STAFF_SECRET),
    project: staffProject(target),
    trusted: issueLink,
    hasAccess: projectAccess(env, target.project),
    site: () => readSiteAccess(env, target),
  });
  if (result instanceof Response) return result;
  return proxyStaff(scoped, env, target, result);
}

const forbidden = () => new Response("Forbidden", { status: 403 });
const notFound = () => new Response("Not found", { status: 404 });

function approvedByHost(request: Request, token: string) {
  if (!token) return false;
  const encoder = new TextEncoder();
  const supplied = encoder.encode(request.headers.get("X-Pakshi-Activation") ?? "");
  const expected = encoder.encode(token);
  return supplied.length === expected.length && crypto.subtle.timingSafeEqual(expected, supplied);
}

const domainConflict = () =>
  new Response("Domain is unavailable or its assignment changed", { status: 409 });

async function domain(request: Request, bucket: R2Bucket, target: Project, hostname: string) {
  if (!(await readRoute(bucket, target.project)))
    return new Response("Publish the project before connecting a domain", { status: 409 });
  if (request.method === "GET") {
    const claim = await readDomain(bucket, hostname);
    if (!claim) return Response.json(null);
    if (claim.state === "detached")
      return Response.json({ state: claim.state, generation: claim.generation });
    return claim.project === target.project ? Response.json(claim) : domainConflict();
  }
  const change = domainChangeSchema.safeParse(await request.json().catch(() => null));
  if (!change.success || change.data.hostname !== hostname)
    return new Response("Invalid domain change", { status: 400 });
  const claim = await setDomain(bucket, target.project, change.data);
  return claim ? Response.json(claim) : domainConflict();
}

/** Passes one of the deployment's requests on to a Runtime, which may have no visitors yet. */
async function reachRuntime(request: Request, env: Bindings, target: Project, rest: string[]) {
  const [name = "", ...path] = rest;
  if (!isWorkerOf(target.project, "runtime", name)) return forbidden();
  const url = new URL("https://staff");
  url.pathname = path.join("/");
  url.search = new URL(request.url).search;
  if (url.pathname === "/initialize") await initializeStaff(env.STAFF_DB);
  const headers = staffHeaders(env, target);
  for (const header of ["X-Pakshi-Version", "X-Pakshi-Given"]) {
    const value = request.headers.get(header);
    if (value !== null) headers.set(header, value);
  }
  const { method, body } = request;
  return env.RUNTIMES.get(name).fetch(new Request(url, { method, body, headers }));
}

async function handle(request: Request, env: Bindings) {
  const config = controlConfigSchema.parse(env.CONTROL);
  const [, resource, project, operation, ...rest] = new URL(request.url).pathname.split("/");
  const actor = await authenticate(request, config);
  if (env.CLOUD_ACCOUNTS === true && resource === "cloud") {
    const operator = Boolean(actor) && approvedByHost(request, env.ACTIVATION_TOKEN);
    const response = await accounts(request, env, config, operator, async (name) => {
      const site = config.projects.find((entry) => staffProject(entry) === name);
      return site ? readSiteAccess(env, site) : { modules: [], permissions: [] };
    });
    if (response) return response;
  }
  if (
    !actor &&
    (operation !== "staff" || (env.CLOUD_ACCOUNTS !== true && request.headers.has("Authorization")))
  )
    return new Response("Unauthorized", { status: 401, headers: { "WWW-Authenticate": "Bearer" } });

  if (resource !== "projects") return notFound();
  const target = config.projects.find((p) => p.project === project);
  if (!target) return forbidden();
  const role =
    actor === target.owner ? "owner" : target.grants.find((g) => g.operator === actor)?.role;
  if (actor && !role) return forbidden();
  const { method } = request;
  if (operation === "staff") {
    return staff(request, env, target, "/" + rest.join("/"), actor, role);
  }
  if (!actor || !role || role === "staff") return forbidden();
  const bucket = env.RELEASES;
  if (operation === undefined && method === "GET") {
    const hostname = siteHostname(env.SITE_ADDRESS, target.project);
    const route = await readRoute(bucket, target.project);
    return Response.json({ owner: target.owner, hostname, role, route });
  }
  if (operation === "domains" && !rest.length && method === "GET") {
    return Response.json(await servedDomains(bucket, target.project));
  }
  if (operation === "domains" && rest.length === 1 && (method === "GET" || method === "PUT")) {
    if (role !== "owner" || !approvedByHost(request, env.ACTIVATION_TOKEN)) return forbidden();
    const hostname = customHostnameSchema.safeParse(rest[0]);
    if (!hostname.success) return new Response("Invalid custom hostname", { status: 400 });
    if (projectAt(env.SITE_ADDRESS, hostname.data)) return domainConflict();
    return domain(request, bucket, target, hostname.data);
  }
  const publishes =
    (role === "owner" || role === "publisher") && approvedByHost(request, env.ACTIVATION_TOKEN);
  if (operation === "runtimes" && rest.length > 1 && method === "POST")
    return publishes ? reachRuntime(request, env, target, rest) : forbidden();
  if (operation === "route" && !rest.length && method === "PUT")
    return publishes
      ? switchRoute(request, {
          bucket,
          project: target.project,
          origin: siteOrigin(env, target),
          sites: env.SITES,
          installation: env.INSTALLATION,
        })
      : forbidden();
  return notFound();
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
