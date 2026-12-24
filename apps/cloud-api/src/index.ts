import { controlConfigSchema, type ControlConfig, type Project } from "@repo/cloud-contract";
import { cliStaff, cloudError, staffAccess } from "@repo/cloud-staff";
import {
  customHostnameSchema,
  domainChangeSchema,
  matchesDomain,
  previewKey,
  readDomain,
  type Route,
  runtimeName,
  setDomain,
} from "@repo/domains";
import { consumeJobs, type JobMessage, type QueuedJob } from "@repo/jobs";
import { isModuleOperation, requestGrants } from "@repo/permissions";
import { dispatchSite } from "@repo/site-callbacks/dispatch";
import type { CallSite } from "@repo/site-callbacks/types";
import {
  authorize,
  initializeStaff,
  isOperatorLink,
  memberAllows,
  type SiteAccess,
} from "@repo/staff-directory";
import { serveStudio } from "@repo/studio-assets";
import { z } from "zod";

import { accounts } from "./accounts.ts";
import {
  activate,
  get,
  list,
  prepareActivation,
  release,
  upload,
  type SiteNamespace,
} from "./releases.ts";
import { selectWorkflows, type WorkflowPublisher } from "./workflows.ts";

/** The live release, and how to reach the Site Worker that serves it. */
interface LiveRelease {
  /** Whether the site has any, so that Studio offers its runs. */
  readonly workflows: boolean;
  readonly id: string;
  readonly deployment: number;
  readonly site: CallSite;
}

interface RuntimeNamespace {
  get(name: string): {
    fetch(request: Request): Promise<Response>;
    managedStaff(release: LiveRelease, request: Request): Promise<Response>;
    managedWebhook(release: LiveRelease, request: Request): Promise<Response>;
    managedJob(
      release: LiveRelease,
      job: QueuedJob,
      allows: (member: string, permission: string) => Promise<boolean>,
    ): Promise<boolean>;
    drain(release: LiveRelease): Promise<void>;
  };
}

interface Bindings {
  /** Prefixes the environment ID of every Runtime this installation owns. */
  INSTALLATION: string;
  CONTROL: ControlConfig;
  CLOUD_ACCOUNTS?: boolean;
  ACTIVATION_TOKEN: string;
  RELEASES: R2Bucket;
  DRAFT_PREVIEWS: R2Bucket;
  PRODUCTION_WORKFLOW_CODE: R2Bucket;
  PREVIEW_WORKFLOW_CODE: R2Bucket;
  PRODUCTION_SITES: SiteNamespace;
  PREVIEW_SITES: SiteNamespace;
  STAFF_TOKENS: string;
  STAFF_DB: D1Database;
  STAFF_SECRET: string;
  STAFF_ORIGIN: string;
  PRODUCTION_RUNTIMES: RuntimeNamespace;
  PREVIEW_RUNTIMES: RuntimeNamespace;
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

function runtime(env: Bindings, target: Project, name: string) {
  const namespace =
    target.environment === "production" ? env.PRODUCTION_RUNTIMES : env.PREVIEW_RUNTIMES;
  return namespace.get(name);
}

function sites(env: Bindings, target: Project) {
  return target.environment === "production" ? env.PRODUCTION_SITES : env.PREVIEW_SITES;
}

function live(env: Bindings, target: Project, route: Route): LiveRelease {
  return {
    id: route.schema,
    deployment: route.deployment,
    workflows: route.workflows !== undefined,
    async site(call) {
      if (expired(target) || (await release(env.RELEASES, target)).route?.site !== route.site)
        throw new Error("The active site changed.");
      return dispatchSite(sites(env, target), route.site).pakshi(call);
    },
  };
}

function staffHeaders(env: Bindings, target: Project) {
  const tokens = z.record(z.string(), z.string().min(1)).parse(JSON.parse(env.STAFF_TOKENS));
  if (!Object.hasOwn(tokens, target.project)) throw new Error("Missing Runtime staff credential.");
  return new Headers({ Authorization: `Bearer ${tokens[target.project]}` });
}

function workflowPublisher(env: Bindings, target: Project): WorkflowPublisher {
  return {
    code:
      target.environment === "production"
        ? env.PRODUCTION_WORKFLOW_CODE
        : env.PREVIEW_WORKFLOW_CODE,
    headers: staffHeaders(env, target),
    runtime: (name) => runtime(env, target, name),
  };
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
  const { route } = await release(env.RELEASES, target);
  if (route?.workflows) headers.set("X-Pakshi-Workflow-Deployment", String(route.deployment));
  else if (pathname === "/workflows" || pathname.startsWith("/workflows/")) return notFound();
  const preview = pathname === "/api/content/preview";
  if (preview && !route) return notFound();
  const service = runtime(env, target, route?.runtime ?? runtimeName(target));
  const forwarded = new Request(url, {
    method: request.method,
    body: request.body,
    headers,
    redirect: "manual",
  });
  const result = await (route
    ? service.managedStaff(live(env, target, route), forwarded)
    : service.fetch(forwarded));
  if (!preview || !route || !result.ok) return result;
  const grant = z
    .union([
      z.object({
        status: z.literal("issued"),
        token: z.string().min(1),
        expiresAt: z.int().positive(),
        url: z.literal("https://" + route.hostname + "/__pakshi/preview"),
      }),
      z.object({ status: z.enum(["conflict", "changed"]) }),
    ])
    .parse(await result.json());
  if (grant.status === "issued")
    await env.DRAFT_PREVIEWS.put(previewKey(route, grant.token), String(grant.expiresAt));
  return Response.json(grant);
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

/** The name that the staff database knows an environment by. */
const staffProject = ({ environment, project }: Project) => `${environment}:${project}`;

async function readSiteAccess(env: Bindings, target: Project) {
  const result = await proxyStaff(new Request("https://staff/modules"), env, target);
  if (!result.ok) throw new Error("Could not load project modules");
  return siteAccess.parse(await result.json());
}

const staffOperatorGrants = [
  "jobs.read",
  "auth.read",
  "forms.inbox.read",
  "forms.inbox.manage",
  "forms.edit",
  "forms.publish",
  "content.edit",
  "content.publish",
  "media.manage",
];
const ownerOperatorGrants = [
  "jobs.manage",
  "auth.manage",
  "auth.delete",
  "auth.visitors",
  // The test inbox holds sign-in codes.
  "email.test",
  ...staffOperatorGrants,
  "forms.inbox.delete",
  "workflows.manage",
];

function projectAccess(env: Bindings, target: Project) {
  if (env.CLOUD_ACCOUNTS === true)
    return (account: string) => staffAccess(env.STAFF_DB, target.project, account);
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
    return proxyStaff(scoped, env, target, await cliStaff(request, env, target));
  }
  const studio = serveStudio(request, "https://" + target.hostname);
  if (studio) return studio;

  const { method } = request;
  if (path === "/workflow-catalogue/recover") {
    if (
      (role !== "owner" && role !== "publisher") ||
      !approvedByHost(request, env.ACTIVATION_TOKEN)
    )
      return forbidden();
    if (method !== "POST") return notFound();
    const { route } = await release(env.RELEASES, target);
    if (!route?.workflows) return notFound();
    const rejected = await selectWorkflows(workflowPublisher(env, target), route);
    if (rejected) return rejected;
    const response = await proxyStaff(scoped, env, target);
    return response.ok ? new Response(String(route.deployment)) : response;
  }
  if (path === "/schema/prepare") {
    if (
      (role !== "owner" && role !== "publisher") ||
      !approvedByHost(request, env.ACTIVATION_TOKEN)
    )
      return forbidden();
    if (method !== "POST") return notFound();
    return proxyStaff(scoped, env, target);
  }
  if (path === "/initialize") {
    if (role !== "owner" && role !== "publisher") return forbidden();
    if (method !== "POST") return notFound();
    await initializeStaff(env.STAFF_DB);
    return proxyStaff(scoped, env, target);
  }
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
      permissions: role === "owner" ? ownerOperatorGrants : staffOperatorGrants,
    });
  }
  const result = await authorize(scoped, {
    db: env.STAFF_DB,
    secret: z.string().min(32).parse(env.STAFF_SECRET),
    project: staffProject(target),
    trusted: issueLink,
    hasAccess: projectAccess(env, target),
    site: () => readSiteAccess(env, target),
  });
  if (result instanceof Response) return result;
  return proxyStaff(scoped, env, target, result);
}

const forbidden = () => new Response("Forbidden", { status: 403 });
const notFound = () => new Response("Not found", { status: 404 });

function expired(target: Project) {
  return target.expiresAt !== undefined && target.expiresAt <= Date.now();
}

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
  const { route } = await release(bucket, target);
  if (!route)
    return new Response("Publish the project before connecting a domain", { status: 409 });
  if (request.method === "GET") {
    const claim = await readDomain(bucket, hostname);
    if (!claim) return Response.json(null);
    if (claim.state === "detached")
      return Response.json({ state: claim.state, generation: claim.generation });
    return matchesDomain(claim, route) ? Response.json(claim) : domainConflict();
  }
  const change = domainChangeSchema.safeParse(await request.json().catch(() => null));
  if (!change.success || change.data.hostname !== hostname)
    return new Response("Invalid domain change", { status: 400 });
  const claim = await setDomain(bucket, route, change.data);
  return claim ? Response.json(claim) : domainConflict();
}

/**
 * Passes a module's public address on to the live release, which only answers the webhooks its
 * modules declare. The sender has no account here, so the module verifies the request itself.
 */
async function webhook(request: Request, env: Bindings, target: Project, path: string) {
  const url = new URL(request.url);
  if (url.origin !== env.STAFF_ORIGIN) return forbidden();
  if (expired(target)) return new Response("Preview expired", { status: 410 });
  const { route } = await release(env.RELEASES, target);
  if (!route) return notFound();
  url.pathname = path;
  const forwarded = new Request(url, new Request(request, { redirect: "manual" }));
  forwarded.headers.delete("Cookie");
  return runtime(env, target, route.runtime).managedWebhook(live(env, target, route), forwarded);
}

async function handle(request: Request, env: Bindings) {
  const config = controlConfigSchema.parse(env.CONTROL);
  const [, resource, project, operation, ...rest] = new URL(request.url).pathname.split("/");
  if (resource === "projects" && operation === "staff" && rest[0] === "webhooks") {
    const target = config.projects.find((entry) => entry.project === project);
    return target ? webhook(request, env, target, "/" + rest.join("/")) : notFound();
  }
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
  const upgrading = operation === "upgrade-runtime" && !rest.length;
  if (expired(target) && (operation === "staff" || upgrading || method !== "GET")) {
    return new Response("Preview expired", { status: 410 });
  }
  if (operation === "staff") {
    return staff(request, env, target, "/" + rest.join("/"), actor, role);
  }
  if (!actor || !role || role === "staff") return forbidden();
  const bucket = env.RELEASES;
  if (upgrading) {
    if (role !== "owner" || !approvedByHost(request, env.ACTIVATION_TOKEN)) return forbidden();
    if (method === "POST") {
      const activation = await prepareActivation(bucket, target, actor, request);
      if (activation instanceof Response) return activation;
      if (!activation.upgradeRuntime)
        return new Response("Expected a Runtime upgrade", { status: 400 });
      return runtime(env, target, activation.record.runtime).fetch(
        new Request("https://staff/initialize", {
          method: "POST",
          headers: staffHeaders(env, target),
          redirect: "manual",
        }),
      );
    }
  }
  if ((operation === undefined || upgrading) && method === "GET") {
    const { owner, hostname, environment, expiresAt } = target;
    const { route } = await release(bucket, target);
    return Response.json({ owner, hostname, environment, expiresAt, role, route });
  }
  if (operation === "builds") {
    if (rest.length === 0 && method === "GET") return list(bucket, target);
    const [id] = rest;
    if (rest.length !== 1 || !id) return notFound();
    if (method === "GET") return get(bucket, target, id);
    if (method === "PUT") {
      if (role === "reader") return forbidden();
      return upload(bucket, target, id, actor, request);
    }
  }
  if (operation === "domains" && rest.length === 1 && (method === "GET" || method === "PUT")) {
    if (
      role !== "owner" ||
      target.environment !== "production" ||
      !approvedByHost(request, env.ACTIVATION_TOKEN)
    )
      return forbidden();
    const hostname = customHostnameSchema.safeParse(rest[0]);
    if (!hostname.success) return new Response("Invalid custom hostname", { status: 400 });
    if (config.projects.some((p) => p.hostname === hostname.data)) return domainConflict();
    return domain(request, bucket, target, hostname.data);
  }
  if (operation === "activate" && !rest.length && method === "POST") {
    const publish = role === "owner" || role === "publisher";
    if (!publish || !approvedByHost(request, env.ACTIVATION_TOKEN)) return forbidden();
    return activate(
      bucket,
      target,
      actor,
      request,
      sites(env, target),
      workflowPublisher(env, target),
    );
  }
  return notFound();
}

/** Answers for team members and for the operators who can open this project's Studio. */
function staffCheck(env: Bindings, target: Project) {
  return async (member: string, permission: string) => {
    if (member.startsWith("operator:")) {
      const id = member.slice("operator:".length);
      const grants =
        id === target.owner
          ? ownerOperatorGrants
          : target.grants.some((grant) => grant.operator === id && grant.role === "staff")
            ? staffOperatorGrants
            : [];
      return grants.includes(permission);
    }
    // Only a standalone site's own operator token acts as "operator".
    return (
      member !== "operator" &&
      memberAllows(
        env.STAFF_DB,
        staffProject(target),
        member,
        permission,
        projectAccess(env, target),
      )
    );
  };
}

async function deliver(env: Bindings, target: Project) {
  if (expired(target)) return;
  const { route } = await release(env.RELEASES, target);
  if (route) {
    await runtime(env, target, route.runtime).drain(live(env, target, route));
    if (route.workflows) {
      const rejected = await selectWorkflows(workflowPublisher(env, target), route);
      if (rejected) throw new Error("Could not recover the workflow catalogue.");
    }
  }
}

/** All environments share one queue. Each message names the one it belongs to. */
async function runJob(env: Bindings, job: QueuedJob) {
  const { projects } = controlConfigSchema.parse(env.CONTROL);
  const target = projects.find(
    (project) => job.body.environment === `${runtimeName(project)}-${env.INSTALLATION}`,
  );
  // Nothing can run the work of a removed project or an expired preview.
  if (!target || expired(target)) return true;
  const { route } = await release(env.RELEASES, target);
  if (!route) return false;
  return runtime(env, target, route.runtime).managedJob(
    live(env, target, route),
    job,
    staffCheck(env, target),
  );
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
  scheduled(_event, env, context) {
    const { projects } = controlConfigSchema.parse(env.CONTROL);
    for (const target of projects) context.waitUntil(deliver(env, target));
  },
  queue(batch, env) {
    return consumeJobs(batch, (job) => runJob(env, job));
  },
} satisfies ExportedHandler<Bindings, JobMessage>;
