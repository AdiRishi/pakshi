import type { makeContent } from "@pakshi/content-runtime";
import type { makeEmail } from "@pakshi/email-runtime";
import type { makeForms } from "@pakshi/forms-runtime";
import type { makeMedia } from "@pakshi/media-runtime";
import type { StaffMember } from "@pakshi/runtime";
import { Draft, InboxChange, InboxQuery, PublishInput, Retention } from "@repo/forms-contract";
import { moduleNames, type RuntimeConfig } from "@repo/module-plan";
import { isModuleOperation, requestGrants, type ModulePermission } from "@repo/permissions";
import { Grants } from "@repo/permissions/schema";
import { authorize, isOperatorLink } from "@repo/staff-directory";
import type { makeTestInbox } from "@repo/test-inbox";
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

/** What the release's modules declare for staff. */
export interface ModuleOperations {
  readonly permissions: readonly ModulePermission[];
  readonly find: (path: string) => {
    readonly permission: string;
    readonly run: (input: Schema.Json, staff: StaffMember) => Effect.Effect<Schema.Json, Error>;
  } | null;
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
  readonly forms:
    | Pick<
        ReturnType<typeof makeForms>,
        | "overview"
        | "draft"
        | "saveDraft"
        | "publish"
        | "list"
        | "open"
        | "download"
        | "inbox"
        | "unreadCount"
        | "exportCsv"
        | "mark"
        | "remove"
        | "retention"
        | "setRetention"
        | "retryWebhook"
      >
    | undefined;
  readonly notifications:
    | {
        readonly email: Pick<ReturnType<typeof makeEmail>, "retry">;
        readonly inbox: Pick<ReturnType<typeof makeTestInbox>, "setAvailable" | "list"> | undefined;
      }
    | undefined;
}

const decodeDraft = Schema.decodeEffect(Schema.fromJsonString(Draft), {
  onExcessProperty: "error",
});
const decodePublish = Schema.decodeEffect(Schema.fromJsonString(PublishInput));
const decodeQuery = Schema.decodeUnknownEffect(InboxQuery, { onExcessProperty: "error" });
const decodeExport = Schema.decodeUnknownEffect(
  Schema.Struct({
    form: Schema.requiredKey(InboxQuery.fields.form),
    status: InboxQuery.fields.status,
    q: InboxQuery.fields.q,
  }),
  { onExcessProperty: "error" },
);
const decodeRetention = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ ...Retention.fields, previous: Retention.fields.days })),
  {
    onExcessProperty: "error",
  },
);
const decodeChange = Schema.decodeEffect(Schema.fromJsonString(InboxChange), {
  onExcessProperty: "error",
});
const decodeAvailability = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ available: Schema.Boolean })),
);
const decodeId = Schema.decodeEffect(Schema.StringFromUriComponent);

function validBearer(request: Request, token: string) {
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

/** `POST /api/<module>/<operation>`, with JSON in and out. */
const callModule = Effect.fnUntraced(function* (
  request: Request,
  { find }: ModuleOperations,
  actor: Actor | "operator",
) {
  const operation = find(new URL(request.url).pathname);
  if (!operation) return notFound();
  if (request.method !== "POST")
    return new Response("Use POST for this operation.", { status: 405 });
  const staff =
    actor === "operator" ? { id: actor, email: null, owner: true, permissions: [] } : actor;
  if (!staff.owner && !staff.permissions.includes(operation.permission))
    return new Response("Forbidden", { status: 403 });
  const input = yield* decodeInput(yield* Effect.promise(() => request.text()));
  const { id, email, owner } = staff;
  return yield* Effect.match(operation.run(input, { id, email, owner }), {
    onSuccess: (output) => Response.json(output),
    onFailure: (error) => {
      if (isInvalidInput(error)) return new Response(error.message, { status: 400 });
      console.error(`${new URL(request.url).pathname} failed: ${error.message}`);
      return new Response("The operation failed.", { status: 500 });
    },
  });
});

const notFound = () => new Response("Not found", { status: 404 });

function result<A>(value: A | null) {
  return value === null ? notFound() : Response.json(value);
}

function mutation(changed: boolean) {
  return changed ? new Response(null, { status: 204 }) : notFound();
}

const route = Effect.fnUntraced(function* (
  request: Request,
  services: StaffServices,
  env: StaffBindings,
  actor: Actor | "operator",
) {
  const {
    config,
    operations,
    initialize,
    forms,
    content,
    media,
    notifications,
    testCodes,
    handleSchema,
    workflows,
  } = services;
  const { method } = request;
  const { pathname, searchParams } = new URL(request.url);
  const [, resource, id, action, extra] = pathname.split("/");
  const body = Effect.promise(() => request.text());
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
  if (!forms) return notFound();
  if (pathname === "/submissions" && method === "GET") {
    return Response.json(yield* forms.list());
  }
  if (pathname === "/forms" && method === "GET") return Response.json(yield* forms.overview());
  if (pathname === "/inbox" && method === "GET") {
    const query = yield* decodeQuery(Object.fromEntries(searchParams));
    return Response.json(yield* forms.inbox(query));
  }
  if (pathname === "/inbox/unread" && method === "GET") {
    return Response.json({ unread: yield* forms.unreadCount() });
  }
  if (pathname === "/inbox/export" && method === "GET") {
    const query = yield* decodeExport(Object.fromEntries(searchParams));
    return (yield* forms.exportCsv(query)) ?? notFound();
  }
  if (pathname === "/test-inbox" && notifications?.inbox) {
    if (method === "GET") return Response.json(yield* notifications.inbox.list());
    if (method === "PUT") {
      const settings = yield* decodeAvailability(yield* body);
      yield* notifications.inbox.setAvailable(settings.available);
      return Response.json(settings);
    }
  }

  if (!id || extra !== undefined) return notFound();
  if (resource === "inbox" && action === undefined && method === "PATCH") {
    const receipt = yield* decodeId(id);
    const change = yield* decodeChange(yield* body);
    return mutation(yield* forms.mark(receipt, change));
  }
  if (resource === "attachments" && action === undefined && method === "GET") {
    const question = searchParams.get("question");
    if (!question || searchParams.size !== 1) return notFound();
    const receipt = yield* decodeId(id);
    return (yield* forms.download(receipt, question)) ?? notFound();
  }
  if (resource === "submissions") {
    const receipt = yield* decodeId(id);
    if (action === undefined && method === "GET") return result(yield* forms.open(receipt));
    if (action === undefined && method === "DELETE") return mutation(yield* forms.remove(receipt));
    if (action === "retry-webhook" && method === "POST" && config.forms?.webhook) {
      return Response.json({ retried: yield* forms.retryWebhook(receipt) });
    }
    if (action === "retry" && method === "POST" && notifications) {
      return Response.json({ retried: yield* notifications.email.retry(receipt) });
    }
  }
  if (resource === "forms") {
    const name = yield* decodeId(id);
    if (action === "retention" && method === "GET") return result(yield* forms.retention(name));
    if (action === "retention" && method === "PUT") {
      const { days, previous } = yield* decodeRetention(yield* body);
      const saved = yield* forms.setRetention(name, days, previous);
      if (saved === false) return new Response(null, { status: 409 });
      return mutation(saved === true);
    }
    if (action === "draft" && method === "GET") return result(yield* forms.draft(name));
    if (action === "draft" && method === "PUT") {
      const draft = yield* decodeDraft(yield* body);
      return result(yield* forms.saveDraft(name, draft));
    }
    if (action === "publish" && method === "POST") {
      const input = yield* decodePublish(yield* body);
      return result(yield* forms.publish(name, input));
    }
  }
  return notFound();
});

export async function handleStaff(request: Request, env: StaffBindings, services: StaffServices) {
  const access = await authenticate(request, env, services);
  const response =
    access instanceof Response
      ? access
      : await Effect.runPromise(
          Effect.match(route(request, services, env, access), {
            onSuccess: (response) => response,
            onFailure: () => new Response("Invalid request", { status: 400 }),
          }),
        );
  if (!response.headers.has("Cache-Control")) response.headers.set("Cache-Control", "no-store");
  return response;
}
