import { controlConfigSchema, type ControlConfig, type Project } from "@repo/cloud-contract";
import { runtimeName } from "@repo/domains";
import { permissions, permitsModule, type Session } from "@repo/permissions";
import { authorize, initializeStaff } from "@repo/staff-directory";
import { serveStudio } from "@repo/studio-assets";
import { z } from "zod";

import { activate, get, list, release, upload, type SiteNamespace } from "./releases.ts";

interface RuntimeNamespace {
  get(name: string): {
    fetch(request: Request): Promise<Response>;
    drain(): Promise<void>;
  };
}

interface Bindings {
  CONTROL: ControlConfig;
  ACTIVATION_TOKEN: string;
  RELEASES: R2Bucket;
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

function runtime(env: Bindings, target: Project) {
  const namespace =
    target.environment === "production" ? env.PRODUCTION_RUNTIMES : env.PREVIEW_RUNTIMES;
  return namespace.get(runtimeName(target));
}

async function proxyStaff(request: Request, env: Bindings, target: Project, session?: Session) {
  const tokens = z.record(z.string(), z.string().min(1)).parse(JSON.parse(env.STAFF_TOKENS));
  const token = tokens[target.project];
  if (!Object.hasOwn(tokens, target.project)) throw new Error("Missing Runtime staff credential.");
  const { pathname, search } = new URL(request.url);
  const url = new URL("https://staff");
  url.pathname = pathname;
  url.search = search;
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (session) {
    headers.set("X-Pakshi-Staff", session.id);
    headers.set("X-Pakshi-Permissions", JSON.stringify(session.permissions));
  }
  return runtime(env, target).fetch(
    new Request(url, {
      method: request.method,
      body: request.body,
      headers,
      redirect: "manual",
    }),
  );
}

async function staff(
  request: Request,
  env: Bindings,
  target: Project,
  path: string,
  role: Project["grants"][number]["role"] | "owner" | undefined,
) {
  const url = new URL(request.url);
  if (url.origin !== env.STAFF_ORIGIN) return forbidden();
  const studio = serveStudio(request);
  if (studio) return studio;

  url.pathname = path;
  const scoped = new Request(url, request);
  const { method } = request;
  if (path === "/initialize") {
    if (role !== "owner" && role !== "publisher") return forbidden();
    if (method !== "POST") return notFound();
    await initializeStaff(env.STAFF_DB);
    return proxyStaff(scoped, env, target);
  }
  const bootstrap = path === "/bootstrap";
  if (bootstrap) {
    if (role !== "owner") return forbidden();
    if (method !== "POST") return notFound();
    await initializeStaff(env.STAFF_DB);
  } else if (role) {
    if (role !== "owner" && role !== "staff") return forbidden();
    const testInbox = path === "/test-inbox" && (method === "GET" || method === "PUT");
    if (!testInbox && !permitsModule(scoped, permissions)) return forbidden();
    return proxyStaff(scoped, env, target);
  }
  const result = await authorize(scoped, {
    db: env.STAFF_DB,
    secret: z.string().min(32).parse(env.STAFF_SECRET),
    project: `${target.environment}:${target.project}`,
    trusted: bootstrap,
  });
  if (result instanceof Response) return result;
  return proxyStaff(scoped, env, target, result);
}

const forbidden = () => new Response("Forbidden", { status: 403 });
const notFound = () => new Response("Not found", { status: 404 });

function expired(target: Project) {
  return target.expiresAt !== undefined && target.expiresAt <= Date.now();
}

async function handle(request: Request, env: Bindings) {
  const config = controlConfigSchema.parse(env.CONTROL);
  const [, resource, project, operation, ...rest] = new URL(request.url).pathname.split("/");
  const actor = await authenticate(request, config);
  if (!actor && (operation !== "staff" || request.headers.has("Authorization")))
    return new Response("Unauthorized", { status: 401, headers: { "WWW-Authenticate": "Bearer" } });

  if (resource !== "projects") return notFound();
  const target = config.projects.find((p) => p.project === project);
  if (!target) return forbidden();
  const role =
    actor === target.owner ? "owner" : target.grants.find((g) => g.operator === actor)?.role;
  if (actor && !role) return forbidden();
  const { method } = request;
  if (expired(target) && (operation === "staff" || method !== "GET")) {
    return new Response("Preview expired", { status: 410 });
  }
  if (operation === "staff") {
    return staff(request, env, target, "/" + rest.join("/"), role);
  }
  if (!actor || !role || role === "staff") return forbidden();
  const publish = role === "owner" || role === "publisher";
  const bucket = env.RELEASES;
  if (operation === undefined && method === "GET") {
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
  if (operation === "activate" && !rest.length && method === "POST") {
    if (!publish || !env.ACTIVATION_TOKEN) return forbidden();
    const encoder = new TextEncoder();
    const supplied = encoder.encode(request.headers.get("X-Pakshi-Activation") ?? "");
    const expected = encoder.encode(env.ACTIVATION_TOKEN);
    if (supplied.length !== expected.length || !crypto.subtle.timingSafeEqual(expected, supplied))
      return forbidden();
    const sites = target.environment === "production" ? env.PRODUCTION_SITES : env.PREVIEW_SITES;
    return activate(bucket, target, actor, request, sites);
  }
  return notFound();
}

async function deliver(env: Bindings, target: Project) {
  if (!expired(target) && (await release(env.RELEASES, target)).route) {
    await runtime(env, target).drain();
  }
}

export default {
  async fetch(request: Request, env) {
    try {
      const result = await handle(request, env);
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
} satisfies ExportedHandler<Bindings>;
