import type { StaffMember } from "@pakshi/runtime";
import { InvalidEmail } from "@repo/email-provider";
import { validateModules } from "@repo/module-plan";
import type { Credentials, Json, ModuleBinding, ModuleCall } from "@repo/protocol";
import { consumeJobs, type JobMessage, type QueuedJob } from "@repo/runtime-context";
import type { CallSite } from "@repo/site-callbacks/types";
import { handleStaff } from "@repo/staff-api";
import { canPublish, initializeStaff } from "@repo/staff-directory";
import { serveStudio } from "@repo/studio-assets";
import type { WorkflowRun, WorkflowRuntime } from "@repo/workflow-protocol";
import { WorkflowUnavailable } from "@repo/workflow-protocol/runtime";
import { WorkerEntrypoint } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { siteAuth } from "./auth.ts";
import { handleBackfill } from "./backfill.ts";
import {
  announcePaid,
  contentService,
  drainBuiltins,
  formsService,
  mediaService,
  notifications,
} from "./builtin.ts";
import {
  decodeConfig,
  liveRelease,
  open,
  prepare,
  isInvalidRelease,
  siteCaller,
  switchRelease,
  type Bindings as ReleaseBindings,
  type OpenRelease,
  type Selection,
} from "./release.ts";
import { store } from "./shop.ts";
import { workflowService, type WorkflowBindings } from "./workflows.ts";

export interface Bindings extends ReleaseBindings, WorkflowBindings {
  readonly BACKFILL_LOADER?: WorkerLoader;
  readonly STAFF_TOKEN?: string;
  readonly STAFF_SECRET?: string;
  readonly PAKSHI_VERSION?: WorkerVersionMetadata;
}

/** Which release answers, and how to reach its Site Worker. */
interface Connection extends Selection {
  readonly site?: CallSite | undefined;
}

const isInvalidInput = Schema.is(Schema.TaggedStruct("InvalidInput", { message: Schema.String }));

/** What a managed host says about the environment it routes to. */
export interface ManagedRelease extends Connection {
  readonly deployment: number;
}

function siteWorker({ SITE }: Bindings): CallSite | undefined {
  return SITE && ((call) => SITE.pakshi(call));
}

function visit(context: ExecutionContext, { site, label }: Connection) {
  return {
    waitUntil: (work: Promise<unknown>) => context.waitUntil(work),
    callSite: siteCaller(site, label),
  };
}

/** The site sees what it did wrong. Anything else is logged here, without its details. */
async function answer<A>(name: string, effect: Effect.Effect<A, Error>) {
  try {
    return await Effect.runPromise(effect);
  } catch (error) {
    if (isInvalidInput(error)) throw new Error(error.message);
    console.error(`${name} failed: ${error instanceof Error ? error.message : String(error)}`);
    throw new Error("The Runtime could not complete the request.");
  }
}

function connect(env: Bindings, context: ExecutionContext, connection: Connection): ModuleBinding {
  return {
    async invoke(call) {
      const { release } = await open(env, connection);
      return answer(
        `${call.module}.${call.operation}`,
        release.invoke(call, visit(context, connection)),
      );
    },
    async request(module, request, credentials) {
      const { release } = await open(env, connection);
      return answer(
        `A ${module} request`,
        release.request(module, request, { ...visit(context, connection), credentials }),
      );
    },
  };
}

const isSiteProps = Schema.is(
  Schema.Struct({
    release: Schema.optionalKey(Schema.NonEmptyString),
    schema: Schema.optionalKey(Schema.NonEmptyString),
    deployment: Schema.optionalKey(Schema.Int),
  }),
);

/** The Site Worker's private connection. Its properties name the release it was built for. */
export class SiteApi extends WorkerEntrypoint<Bindings> implements ModuleBinding {
  #connection(): Connection {
    const { schema, release, deployment } = isSiteProps(this.ctx.props) ? this.ctx.props : {};
    return { site: siteWorker(this.env), id: schema, label: release, deployment };
  }

  invoke(call: ModuleCall): Promise<Json> {
    return connect(this.env, this.ctx, this.#connection()).invoke(call);
  }

  request(module: string, request: Request, credentials?: Credentials): Promise<Response> {
    return connect(this.env, this.ctx, this.#connection()).request(module, request, credentials);
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.method === "GET" && new URL(request.url).pathname === "/ready") {
      await open(this.env, this.#connection());
      return new Response(this.env.RUN_ID, { headers: { "Cache-Control": "no-store" } });
    }
    return new Response("Not found", { status: 404 });
  }
}

function workflows(env: Bindings, context: ExecutionContext, deployment?: number) {
  const site = siteWorker(env);
  return workflowService(env, (id) => connect(env, context, { id, site }), deployment);
}

function workflowConnection(env: Bindings, context: ExecutionContext, allowed: boolean) {
  const service = allowed && workflows(env, context);
  if (!service) throw new WorkflowUnavailable();
  return service;
}

/** What a retained workflow Worker can reach. It is bound to one revision of the code. */
export class WorkflowOperations
  extends WorkerEntrypoint<Bindings, { revision: string }>
  implements WorkflowRuntime
{
  #service(run: WorkflowRun) {
    return workflowConnection(this.env, this.ctx, this.ctx.props.revision === run.revision);
  }

  workflowInput(run: WorkflowRun) {
    return this.#service(run).workflowInput(run);
  }

  workflowInvoke(run: WorkflowRun, call: ModuleCall) {
    return this.#service(run).workflowInvoke(run, call);
  }

  workflowRequest(run: WorkflowRun, module: string, request: Request) {
    return this.#service(run).workflowRequest(run, module, request);
  }
}

function shopFor(
  env: Bindings,
  context: ExecutionContext,
  live: OpenRelease,
  connection: Connection,
  ready: () => Promise<boolean>,
) {
  const defer = (work: Effect.Effect<void>) => context.waitUntil(Effect.runPromise(work));
  return store(env, live.config, {
    defer,
    announce: (event) =>
      live.release
        .within("payments", announcePaid(env, ready)(event), visit(context, connection))
        .pipe(Effect.mapError((error) => (error instanceof Error ? error.message : error))),
  });
}

export default class Runtime extends SiteApi implements WorkflowRuntime {
  #workflows() {
    return workflowConnection(this.env, this.ctx, !!this.env.WORKFLOW_HOST);
  }

  workflowInput(run: WorkflowRun) {
    return this.#workflows().workflowInput(run);
  }

  workflowInvoke(run: WorkflowRun, call: ModuleCall) {
    return this.#workflows().workflowInvoke(run, call);
  }

  workflowRequest(run: WorkflowRun, module: string, request: Request) {
    return this.#workflows().workflowRequest(run, module, request);
  }

  #requireManaged() {
    if (this.env.STAFF_PROJECT) throw new Error("The Runtime is standalone.");
  }

  async ready(id?: string) {
    await open(this.env, { id });
    return this.env.RUN_ID;
  }

  /** The managed gateway passes on the site's two calls and the release it verified. */
  managedInvoke(connection: Connection, call: ModuleCall) {
    this.#requireManaged();
    return connect(this.env, this.ctx, connection).invoke(call);
  }

  managedRequest(
    connection: Connection,
    module: string,
    request: Request,
    credentials?: Credentials,
  ) {
    this.#requireManaged();
    return connect(this.env, this.ctx, connection).request(module, request, credentials);
  }

  managedStaff(release: ManagedRelease, request: Request) {
    this.#requireManaged();
    return this.#staff(request, release);
  }

  /** The managed host owns the queue. `false` asks it to deliver the job again. */
  async managedJob(connection: ManagedRelease, job: QueuedJob) {
    this.#requireManaged();
    return this.#deliver(await open(this.env, connection), connection, job);
  }

  #deliver({ release }: OpenRelease, connection: Connection, job: QueuedJob) {
    return Effect.runPromise(release.deliver(job, visit(this.ctx, connection)));
  }

  override async queue(batch: MessageBatch<JobMessage>) {
    const { env } = this;
    const live = await liveRelease(env);
    const current = live ?? (await open(env));
    const connection = { site: siteWorker(env) };
    await consumeJobs(batch, async (job) => {
      // Recording a failure needs no handler, so any release can do it.
      if (live || job.dead) return this.#deliver(current, connection, job);
      // The pending release may be the only one that knows this job.
      await Effect.runPromise(current.release.hold(job.body));
      return true;
    });
  }

  async #initialize() {
    const { env } = this;
    if (env.STAFF_PROJECT) await initializeStaff(env.DB);
    await prepare(env, env.CONFIG);
    return env.RUN_ID;
  }

  async #prepareRelease(request: Request, current: OpenRelease | undefined) {
    if (!current) return new Response("A release is in progress.", { status: 409 });
    let config;
    try {
      config = decodeConfig(await request.text());
      validateModules(config);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Unknown settings.";
      return new Response(`Invalid release. ${reason}`, { status: 400 });
    }
    try {
      return new Response((await prepare(this.env, config, current.config)).id);
    } catch (error) {
      if (isInvalidRelease(error)) return new Response(error.message, { status: 400 });
      throw error;
    }
  }

  async #changeRelease(request: Request, current: OpenRelease | undefined) {
    const { env } = this;
    const action = new URL(request.url).pathname.slice("/schema/".length);
    if (action === "prepare") return this.#prepareRelease(request, current);
    if (action === "backfill") {
      const content = current?.config.content;
      if (!env.STAFF_PROJECT || !content || !env.BACKFILL_LOADER)
        return new Response(null, { status: 404 });
      return handleBackfill(request, env.DB, content, env.BACKFILL_LOADER);
    }
    return switchRelease(env, action, await request.text());
  }

  async #staff(request: Request, managed?: ManagedRelease) {
    const { env } = this;
    const { pathname } = new URL(request.url);
    // The first request creates the tables that record releases.
    if (pathname === "/initialize") return this.#answerStaff(request, await open(env), managed);
    const live = env.STAFF_PROJECT ? await liveRelease(env) : await open(env, managed);
    if (!live && (pathname.startsWith("/content") || pathname.startsWith("/api/")))
      return new Response("A release is in progress.", { status: 503 });
    return this.#answerStaff(request, live, managed);
  }

  async #answerStaff(
    request: Request,
    live: OpenRelease | undefined,
    managed: ManagedRelease | undefined,
  ) {
    const { env, ctx } = this;
    const current = live ?? (await open(env));
    const { config, release } = current;
    const connection = managed ?? { site: siteWorker(env) };
    const during = visit(ctx, connection);
    const shop = shopFor(env, ctx, current, connection, async () => live !== undefined);
    return handleStaff(request, env, {
      ...shop?.staff,
      config,
      operations: {
        permissions: release.permissions,
        find: (path) => {
          const operation = release.findStaffOperation(path);
          return (
            operation && {
              permission: operation.permission,
              run: (input: Json, staff: StaffMember) =>
                release.runStaffOperation(operation, input, { ...during, staff }),
            }
          );
        },
      },
      workflows: workflows(env, ctx, managed?.deployment),
      testCodes: siteAuth(env, config)?.mailbox?.list,
      initialize: Effect.tryPromise({
        try: () => this.#initialize(),
        catch(error) {
          if (isInvalidRelease(error)) return error;
          throw error;
        },
      }),
      handleSchema: (change: Request) => this.#changeRelease(change, live),
      content: contentService(env, config),
      media: mediaService(env, config),
      forms: formsService(env, config),
      notifications: notifications(env, config),
    });
  }

  override async fetch(request: Request) {
    const { env, ctx } = this;
    try {
      const url = new URL(request.url);
      const { STAFF_PROJECT: project, STAFF_ORIGIN: origin } = env;
      if (project) {
        const allowed = origin
          ? url.origin === origin
          : project === "local" && url.hostname === "127.0.0.1" && url.protocol === "http:";
        if (!allowed) return new Response("Forbidden", { status: 403 });
        if (url.pathname === "/studio" || url.pathname.startsWith("/studio/")) {
          const asset = serveStudio(request, env.SITE_ORIGIN);
          if (asset) return asset;
        }
      }
      if (url.pathname.startsWith("/webhooks/")) {
        const live = await liveRelease(env);
        // Providers send a webhook again after a failure.
        if (!live) return new Response("A release is in progress.", { status: 503 });
        return await answer(
          `The webhook ${url.pathname}`,
          live.release.webhook(request, visit(ctx, { site: siteWorker(env) })),
        );
      }
      if (env.PAYMENT_URL && request.url.startsWith(env.PAYMENT_URL + "test-payments/")) {
        const live = await liveRelease(env);
        const connection = { site: siteWorker(env) };
        // A managed host sends no release here, so its next drain announces the purchase.
        const ready = env.STAFF_PROJECT !== undefined && live !== undefined;
        const current = live ?? (await open(env));
        const shop = shopFor(env, ctx, current, connection, async () => ready);
        if (shop) return await shop.fetch(request);
      }
      return await this.#staff(request);
    } catch (error) {
      if (error instanceof InvalidEmail) return new Response(error.message, { status: 400 });
      console.error(error instanceof Error ? error.message : String(error));
      return new Response("The Runtime could not complete the request.", { status: 500 });
    }
  }

  override scheduled() {
    return this.drain();
  }

  /** Cron runs this every minute, for the environment's own Worker or for a managed host. */
  async drain(authorize?: (actor: string) => Promise<boolean>, managed?: ManagedRelease) {
    const { env, ctx } = this;
    const live = env.STAFF_PROJECT ? await liveRelease(env) : await open(env, managed);
    const { DB, STAFF_PROJECT: project } = env;
    const check = project ? (actor: string) => canPublish(DB, project, actor) : authorize;
    const current = live ?? (await open(env));
    const connection = managed ?? { site: siteWorker(env) };
    await Promise.all([
      live && Effect.runPromise(live.release.tick()),
      drainBuiltins(env, current.config, {
        shop: shopFor(env, ctx, current, connection, async () => live !== undefined),
        canPublish: live && check,
      }),
      workflows(env, ctx)?.recover(),
    ]);
  }
}
