import { validateModules } from "@repo/module-plan";
import type { Credentials, Json, ModuleBinding, ModuleCall } from "@repo/protocol";
import { consumeJobs, type JobMessage, type QueuedJob } from "@repo/runtime-context";
import type { CallSite } from "@repo/site-callbacks/types";
import { handleStaff, validBearer } from "@repo/staff-api";
import { initializeStaff, memberAllows } from "@repo/staff-directory";
import { serveStudio } from "@repo/studio-assets";
import type { WorkflowRun, WorkflowRuntime } from "@repo/workflow-protocol";
import { WorkflowUnavailable } from "@repo/workflow-protocol/runtime";
import { WorkerEntrypoint } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { initializeReleases } from "./deployments.ts";
import {
  decodeConfig,
  liveRelease,
  migrateInstalled,
  newestRelease,
  open,
  prepare,
  runtimeOnlySettings,
  settleNow,
  isInvalidRelease,
  isLocal,
  localJobs,
  siteCaller,
  siteOrigin,
  switchRelease,
  tick,
  type Bindings as ReleaseBindings,
  type OpenRelease,
  type Selection,
} from "./release.ts";
import { workflowService, type WorkflowBindings } from "./workflows.ts";

export interface Bindings extends ReleaseBindings, WorkflowBindings {
  readonly STAFF_TOKEN?: string;
  readonly STAFF_SECRET?: string;
  readonly PAKSHI_VERSION?: WorkerVersionMetadata;
}

/** Which release answers, and how to reach its Site Worker. */
interface Connection extends Selection {
  readonly site?: CallSite | undefined;
  readonly allows?: StaffCheck | undefined;
}

/** Whether a staff member holds a permission now, by its full name. */
type StaffCheck = (member: string, permission: string) => Promise<boolean>;

const decodeNames = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const isInvalidInput = Schema.is(Schema.TaggedStruct("InvalidInput", { message: Schema.String }));

/** How Pakshi Cloud reaches the live Site Worker. A standalone Runtime has a binding to it. */
interface CloudSite {
  readonly site: CallSite;
}

function siteWorker({ SITE }: Bindings): CallSite | undefined {
  return SITE && ((call) => SITE.pakshi(call));
}

function visit(context: ExecutionContext, { site, label, allows }: Connection) {
  return {
    allows: allows ?? null,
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
      const { RUN_ID, PAKSHI_VERSION } = this.env;
      return new Response(PAKSHI_VERSION ? `${RUN_ID}:${PAKSHI_VERSION.id}` : RUN_ID, {
        headers: { "Cache-Control": "no-store" },
      });
    }
    return new Response("Not found", { status: 404 });
  }
}

function workflows(env: Bindings, context: ExecutionContext) {
  const site = siteWorker(env);
  return workflowService(env, (id) => connect(env, context, { id, site }));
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

/**
 * A provider or a buyer opens these addresses without signing in, on the origin where staff
 * sign in. A page there must never run scripts with their session.
 */
async function receive(
  context: ExecutionContext,
  connection: Connection,
  current: OpenRelease,
  request: Request,
) {
  const visitor = new Request(request);
  visitor.headers.delete("Cookie");
  const response = await answer(
    `The webhook ${new URL(request.url).pathname}`,
    current.release.webhook(visitor, visit(context, connection)),
  );
  const safe = new Response(response.body, response);
  safe.headers.append("Content-Security-Policy", "sandbox allow-forms allow-same-origin");
  safe.headers.set("X-Content-Type-Options", "nosniff");
  return safe;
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

  managedStaff({ site }: CloudSite, request: Request) {
    this.#requireManaged();
    return this.#staff(request, { site });
  }

  /** A public address of one of the release's modules, which verifies the sender itself. */
  managedWebhook({ site }: CloudSite, request: Request) {
    this.#requireManaged();
    return this.#webhook(request, { site });
  }

  /** The managed host owns the queue. `false` asks it to deliver the job again. */
  async managedJob({ site }: CloudSite, job: QueuedJob, allows: StaffCheck) {
    this.#requireManaged();
    return this.#deliver(await this.#openForJobs(), { site, allows }, job);
  }

  async #openForJobs() {
    const live = await liveRelease(this.env);
    return { live, current: live ?? (await newestRelease(this.env)) };
  }

  async #deliver(
    { live, current: { release } }: { live: OpenRelease | undefined; current: OpenRelease },
    connection: Connection,
    job: QueuedJob,
  ) {
    // Recording a failure needs no handler, so any release can do it.
    if (live || job.dead)
      return Effect.runPromise(release.deliver(job, visit(this.ctx, connection)));
    // The pending release may be the only one that knows this job.
    await Effect.runPromise(release.hold(job.body));
    return true;
  }

  async #webhook(request: Request, connection: Connection) {
    const live = await liveRelease(this.env);
    // Providers send a webhook again after a failure.
    if (!live) return new Response("A release is in progress.", { status: 503 });
    return receive(this.ctx, connection, live, request);
  }

  override async queue(batch: MessageBatch<JobMessage>) {
    const { env } = this;
    const { DB, STAFF_PROJECT: project } = env;
    const connection: Connection = {
      site: siteWorker(env),
      ...(project && {
        allows: (member, permission) => memberAllows(DB, project, member, permission),
      }),
    };
    const opening = this.#openForJobs();
    // Awaited for each message, so that each gets its own delay if the database is unavailable.
    await consumeJobs(batch, async (job) => this.#deliver(await opening, connection, job));
  }

  /** Leaves collections and their rules to `/schema/prepare`, because another release may be live. */
  async #initialize() {
    const { env, ctx } = this;
    if (env.STAFF_PROJECT) await initializeStaff(env.DB);
    await initializeReleases(env.DB);
    await migrateInstalled(env);
    if (isLocal(env)) {
      const { config } = await open(env);
      const prepared = await prepare(env, config);
      if (!env.CANDIDATE) {
        // Nothing waits for a switch here, because the Runtime starts again with each change.
        await settleNow(env, prepared);
        // A local queue lives in memory, so it is empty whenever the Runtime starts. A job that has
        // failed waits for the developer, and one that has not run yet goes back into the queue.
        const during = visit(ctx, { site: siteWorker(env) });
        await Effect.runPromise(prepared.release.abandonRetries(during));
        await localJobs(env).resume();
      }
    }
    return env.RUN_ID;
  }

  async #prepareRelease(request: Request, current: OpenRelease | undefined) {
    if (!current) return new Response("A release is in progress.", { status: 409 });
    let config;
    let given;
    try {
      const names = request.headers.get("X-Pakshi-Given");
      given = names === null ? null : decodeNames(names);
      config = decodeConfig(await request.text());
      validateModules(config);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Unknown settings.";
      return new Response(`Invalid release. ${reason}`, { status: 400 });
    }
    try {
      const rollback = new URL(request.url).searchParams.has("rollback");
      const { id, release } = await prepare(this.env, config, { current, rollback, given });
      const unread = JSON.stringify(release.unread(given ?? []));
      return new Response(id, { headers: { "X-Pakshi-Unread": unread } });
    } catch (error) {
      if (isInvalidRelease(error)) return new Response(error.message, { status: 400 });
      throw error;
    }
  }

  async #changeRelease(request: Request, current: OpenRelease | undefined) {
    const { env } = this;
    const action = new URL(request.url).pathname.slice("/schema/".length);
    if (action === "prepare") return this.#prepareRelease(request, current);
    return switchRelease(env, action, await request.text());
  }

  async #staff(request: Request, connection: Connection = { site: siteWorker(this.env) }) {
    const { env } = this;
    const { pathname } = new URL(request.url);
    if (pathname === "/runtime-only-settings" && env.STAFF_TOKEN)
      return validBearer(request, env.STAFF_TOKEN)
        ? Response.json(runtimeOnlySettings())
        : new Response("Unauthorized", { status: 401 });
    // The first request creates the tables that record releases.
    if (pathname === "/initialize") return this.#answerStaff(request, await open(env), connection);
    const live = await liveRelease(env);
    if (!live && pathname.startsWith("/api/"))
      return new Response("A release is in progress.", { status: 503 });
    return this.#answerStaff(request, live, connection);
  }

  async #answerStaff(request: Request, live: OpenRelease | undefined, connection: Connection) {
    const { ctx } = this;
    const current = live ?? (await newestRelease(this.env));
    const { config, env, release } = current;
    // A test site only pretends to send email.
    const email = env.MODE === "simulated" ? undefined : release.email;
    const during = visit(ctx, connection);
    return handleStaff(request, env, {
      config,
      operations: {
        permissions: release.permissions,
        find: (path) => release.findStaffOperation(path),
        run: (effect, staff) => release.runStaff(effect, { ...during, staff }),
      },
      workflows: workflows(env, ctx),
      recovery: email && {
        send: (message) => Effect.runPromise(email(message)),
        waitUntil: (work) => ctx.waitUntil(work),
      },
      initialize: Effect.tryPromise({
        try: () => this.#initialize(),
        catch(error) {
          if (isInvalidRelease(error)) return error;
          throw error;
        },
      }),
      handleSchema: (change: Request) => this.#changeRelease(change, live),
    });
  }

  override async fetch(request: Request) {
    const { env } = this;
    // A deployment prepares one version while another serves the site.
    const version = request.headers.get("X-Pakshi-Version");
    if (version && version !== env.PAKSHI_VERSION?.id)
      return new Response("Waiting for the requested Runtime version.", { status: 409 });
    try {
      const url = new URL(request.url);
      const { STAFF_PROJECT: project, STAFF_ORIGIN: origin } = env;
      if (project) {
        const allowed = origin
          ? url.origin === origin
          : project === "local" && url.hostname === "127.0.0.1" && url.protocol === "http:";
        if (!allowed) return new Response("Forbidden", { status: 403 });
        if (url.pathname === "/studio" || url.pathname.startsWith("/studio/")) {
          const asset = serveStudio(request, await siteOrigin(env));
          if (asset) return asset;
        }
      }
      if (url.pathname.startsWith("/webhooks/"))
        return await this.#webhook(request, { site: siteWorker(env) });
      return await this.#staff(request);
    } catch (error) {
      // A release that cannot be built never reaches the staff API, which explains other refusals.
      if (isInvalidRelease(error) && env.STAFF_TOKEN && validBearer(request, env.STAFF_TOKEN))
        return new Response(error.message, { status: 400 });
      console.error(error instanceof Error ? error.message : String(error));
      return new Response("The Runtime could not complete the request.", { status: 500 });
    }
  }

  override scheduled() {
    return this.drain();
  }

  /** Cron runs this every minute, for a standalone Runtime or for Pakshi Cloud. */
  async drain() {
    const { env, ctx } = this;
    const live = await liveRelease(env);
    await Promise.all([live && tick(env, live), workflows(env, ctx)?.recover()]);
  }
}
