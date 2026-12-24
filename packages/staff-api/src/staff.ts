import type { makeContent } from "@pakshi/content-runtime";
import type { makeMedia } from "@pakshi/media-runtime";
import type { InvocationServices, StaffMember, StaffRequest } from "@pakshi/runtime";
import { moduleNames, type RuntimeConfig } from "@repo/module-plan";
import { isModuleOperation, requestGrants, type ModulePermission } from "@repo/permissions";
import { Grants } from "@repo/permissions/schema";
import { authorize, isOperatorLink } from "@repo/staff-directory";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { routeContent } from "./content.ts";
import { routeMedia } from "./media.ts";
import { routeShop, type ShopServices } from "./shop.ts";

export interface StaffBindings {
  readonly SITE_ORIGIN?: string;
  readonly DB: D1Database;
  readonly STAFF_TOKEN?: string;
  readonly STAFF_SECRET?: string;
  readonly STAFF_PROJECT?: string;
  readonly PAKSHI_VERSION?: WorkerVersionMetadata;
  readonly STAFF_ORIGIN?: string;
  readonly WORKFLOW_ENVIRONMENT?: string;
}

type FoundOperation = {
  /** A member needs any one of these. */
  readonly permissions: readonly string[];
} & (
  | {
      readonly run: (input: Schema.Json) => Effect.Effect<Schema.Json, Error, InvocationServices>;
      readonly raw?: never;
    }
  | { readonly raw: StaffRequest["run"]; readonly run?: never }
);

/** What the release's modules declare for staff. */
export interface ModuleOperations {
  readonly permissions: readonly ModulePermission[];
  readonly find: (path: string) => FoundOperation | null;
  readonly run: <A>(
    effect: Effect.Effect<A, Error, InvocationServices>,
    staff: StaffMember,
  ) => Effect.Effect<A, Error>;
}

function enabledModules(env: StaffBindings, request: Request, config: RuntimeConfig) {
  const names = moduleNames(config);
  if (
    env.WORKFLOW_ENVIRONMENT &&
    (env.STAFF_PROJECT || request.headers.has("X-Pakshi-Workflow-Deployment"))
  )
    names.push("workflows");
  return names;
}

export interface StaffServices extends ShopServices {
  readonly config: RuntimeConfig;
  readonly operations: ModuleOperations;
  readonly workflows:
    | { handle(request: Request, operator: boolean): Promise<Response> }
    | undefined;
  /** Prepares, switches and backfills releases for the deployment host. */
  readonly handleSchema: (request: Request) => Promise<Response>;
  readonly testCodes?:
    | (() => Promise<{ messages: readonly { email: string; subject: string; text: string }[] }>)
    | undefined;
  readonly initialize: Effect.Effect<string, { readonly message: string }>;
  readonly content: ReturnType<typeof makeContent> | undefined;
  readonly media: ReturnType<typeof makeMedia> | undefined;
}

/** Whether the operator sent this, from outside a browser. */
export function validBearer(request: Request, token: string) {
  if (request.headers.has("Origin") || request.headers.has("Sec-Fetch-Site")) return false;
  const encoder = new TextEncoder();
  const expected = encoder.encode(`Bearer ${token}`);
  const supplied = encoder.encode(request.headers.get("Authorization") ?? "");
  return expected.length === supplied.length && crypto.subtle.timingSafeEqual(expected, supplied);
}

const decodeGrants = Schema.decodeOption(Schema.fromJsonString(Grants));
const decodeInput = Schema.decodeEffect(Schema.fromJsonString(Schema.Json));

const isInvalidInput = Schema.is(Schema.TaggedStruct("InvalidInput", { message: Schema.String }));

interface Actor extends StaffMember {
  readonly permissions: readonly string[];
}
const unauthorized = () =>
  new Response("Unauthorized", { status: 401, headers: { "WWW-Authenticate": "Bearer" } });

async function authenticate(
  request: Request,
  env: StaffBindings,
  { config, operations }: StaffServices,
): Promise<Response | Actor | "operator"> {
  const { STAFF_TOKEN: token, STAFF_PROJECT: project, STAFF_SECRET: secret } = env;
  if (!token?.trim()) return unauthorized();
  const trusted = request.headers.has("Authorization");
  if (trusted && !validBearer(request, token)) return unauthorized();
  if (project) {
    if (trusted && !isOperatorLink(new URL(request.url).pathname)) return "operator";
    if (!secret?.trim()) return unauthorized();
    return authorize(request, {
      db: env.DB,
      secret,
      project,
      trusted,
      site: async () => ({
        modules: enabledModules(env, request, config),
        permissions: operations.permissions,
      }),
    });
  }

  if (!trusted) return unauthorized();
  const id = request.headers.get("X-Pakshi-Staff");
  const grants = request.headers.get("X-Pakshi-Permissions");
  if (id === null && grants === null) return "operator";
  const permissions = decodeGrants(grants ?? "");
  if (!id || Option.isNone(permissions) || !requestGrants(request, permissions.value).length) {
    return new Response("Forbidden", { status: 403 });
  }
  return {
    id,
    email: request.headers.get("X-Pakshi-Email"),
    owner: request.headers.get("X-Pakshi-Owner") === "1",
    permissions: permissions.value,
  };
}

/** A page on this origin could use the member's session, so a module's response never runs scripts. */
function sandboxed(response: Response) {
  const copy = new Response(response.body, response);
  // Browsers enforce every policy, so this one adds to the handler's own.
  copy.headers.append("Content-Security-Policy", "sandbox");
  copy.headers.set("X-Content-Type-Options", "nosniff");
  return copy;
}

/** `/api/<module>/<operation>`. An operation is a POST with JSON in and out. */
const callModule = Effect.fnUntraced(function* (
  request: Request,
  { find, run }: ModuleOperations,
  actor: Actor | "operator",
) {
  const { pathname } = new URL(request.url);
  const operation = find(pathname);
  if (!operation) return notFound();
  if (operation.run && request.method !== "POST")
    return new Response("Use POST for this operation.", { status: 405 });
  const staff =
    actor === "operator" ? { id: actor, email: null, owner: true, permissions: [] } : actor;
  if (!staff.owner && !operation.permissions.some((id) => staff.permissions.includes(id)))
    return new Response("Forbidden", { status: 403 });
  const work = operation.run
    ? Effect.map(
        operation.run(yield* decodeInput(yield* Effect.promise(() => request.text()))),
        (output) => Response.json(output),
      )
    : Effect.map(operation.raw(request), sandboxed);
  const { id, email, owner } = staff;
  return yield* Effect.match(run(work, { id, email, owner }), {
    onSuccess: (response) => response,
    onFailure: (error) => {
      if (isInvalidInput(error)) return new Response(error.message, { status: 400 });
      console.error(`${pathname} failed: ${error.message}`);
      return new Response("The operation failed.", { status: 500 });
    },
  });
});

const notFound = () => new Response("Not found", { status: 404 });

const route = Effect.fnUntraced(function* (
  request: Request,
  services: StaffServices,
  env: StaffBindings,
  actor: Actor | "operator",
) {
  const { config, operations, initialize, content, media, testCodes, handleSchema, workflows } =
    services;
  const { method } = request;
  const { pathname } = new URL(request.url);
  const [, resource] = pathname.split("/");
  const version = request.headers.get("X-Pakshi-Version");
  if (
    (pathname === "/initialize" ||
      pathname.startsWith("/schema/") ||
      pathname.startsWith("/workflow-catalogue")) &&
    version &&
    env.PAKSHI_VERSION?.id !== version
  )
    return new Response("Waiting for the requested Runtime version.", { status: 409 });
  if (/^\/(?:workflows|workflow-catalogue)(?:\/|$)/u.test(pathname)) {
    if (workflows)
      return yield* Effect.promise(() => workflows.handle(request, actor === "operator"));
    if (actor === "operator" && pathname === "/workflow-catalogue" && method === "GET")
      return new Response(null, { status: 204 });
    return notFound();
  }
  if (pathname.startsWith("/schema/") && method === "POST" && actor === "operator")
    return yield* Effect.promise(() => handleSchema(request));
  if (pathname === "/initialize" && method === "POST") {
    return yield* Effect.match(initialize, {
      onSuccess: (runId) => new Response(version ? runId + ":" + version : runId),
      onFailure: (error) => new Response(error.message, { status: 400 }),
    });
  }
  if (
    pathname === "/preview-release" &&
    method === "POST" &&
    actor === "operator" &&
    env.STAFF_PROJECT &&
    content
  ) {
    const release = request.headers.get("X-Pakshi-Release");
    if (!release) return new Response("Missing release", { status: 400 });
    yield* Effect.promise(() => content.setPreviewRelease(release));
    return new Response(release);
  }
  if (pathname === "/test-auth-inbox" && method === "GET" && actor === "operator" && testCodes) {
    return Response.json(yield* Effect.promise(testCodes));
  }
  if (pathname === "/modules" && method === "GET")
    return Response.json({
      modules: enabledModules(env, request, config),
      permissions: operations.permissions,
    });
  if (isModuleOperation(request)) return yield* callModule(request, operations, actor);
  if (resource === "commerce" || resource === "orders" || resource === "payments") {
    if (actor === "operator" || actor.id === "operator" || actor.id.startsWith("operator:")) {
      return new Response("Forbidden", { status: 403 });
    }
    return yield* routeShop(request, services);
  }
  if (media && (pathname === "/media" || pathname.startsWith("/media/"))) {
    return yield* Effect.promise(() => routeMedia(request, media));
  }
  if (pathname === "/content" && method === "GET") return Response.json(config.content ?? null);
  if (pathname.startsWith("/content/") && content && config.content) {
    return yield* routeContent({
      request,
      config: config.content,
      content,
      actor: actor === "operator" ? actor : actor.id,
      siteOrigin: env.SITE_ORIGIN,
    });
  }
  return notFound();
});

export async function handleStaff(request: Request, env: StaffBindings, services: StaffServices) {
  const access = await authenticate(request, env, services);
  const answer =
    access instanceof Response
      ? access
      : await Effect.runPromise(
          Effect.match(route(request, services, env, access), {
            onSuccess: (response) => response,
            onFailure: () => new Response("Invalid request", { status: 400 }),
          }),
        );
  // The headers of a redirect or a fetched response cannot change.
  const response = new Response(answer.body, answer);
  if (!response.headers.has("Cache-Control")) response.headers.set("Cache-Control", "no-store");
  return response;
}
