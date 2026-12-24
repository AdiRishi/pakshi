import { Email } from "@pakshi/email-service";
import {
  InvalidRelease,
  type CoreServices,
  type InvocationServices,
  type RuntimeModule,
  type StaffMember,
} from "@pakshi/runtime";
import { makeJobs, type JobQueue, type OwnedSchedule, type QueuedJob } from "@repo/jobs";
import type { Credentials, Json, JsonObject, ModuleCall } from "@repo/protocol";
import { SiteOptions } from "@repo/site-callbacks";
import type { HealthProblem } from "@repo/studio-contract/site";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { jobsModule } from "./activity.ts";
import {
  arrive,
  coreServices,
  guestsModule,
  limitsModule,
  siteModule,
  type Arrival,
  type HostEnvironment,
} from "./core.ts";
import { openDatabase } from "./database.ts";
import {
  findStaffOperation,
  invokeSite,
  jobGaveUp,
  receiveWebhook,
  requestSite,
  runJob,
} from "./dispatch.ts";
import type { Bucket } from "./host.ts";
import {
  loadModules,
  prepareModules,
  settleModules,
  type PreparedRelease,
  type LoadedModules,
  type LoadedRelease,
  type ModuleEntry,
} from "./modules.ts";
import { layOut, studioModule, teamModule, type Place } from "./studio.ts";

export interface ReleaseOptions {
  readonly db: D1Database;
  readonly queue: JobQueue;
  readonly environment: HostEnvironment;
  readonly files: Bucket;
  readonly limiter: RateLimit;
  readonly images: Pick<ImagesBinding, "input">;
  /** The host generates one for each environment. Every module's own keys come from it. */
  readonly moduleSecret: string;
  /** The operator's settings, by their full names. */
  readonly secrets: Readonly<Record<string, string>>;
  readonly savedSecrets?: readonly string[] | undefined;
  readonly site: SiteOptions;
  /** The site's modules, in the order of Studio's navigation. */
  readonly modules: readonly ModuleEntry[];
  /** Modules that the host adds, such as workflows. Studio lists them after the site's. */
  readonly hostModules?: readonly ModuleEntry[];
  /** What the host knows of this release that needs a person. */
  readonly problems?: Effect.Effect<readonly HealthProblem[], Error>;
}

type Visit = Omit<Arrival, "credentials" | "staff">;

const decodeSchedules = Schema.decodeUnknownEffect(SiteOptions.fields.schedules);

const ownedSchedules = Effect.fnUntraced(function* (modules: LoadedModules) {
  const owned: OwnedSchedule[] = [];
  for (const [module, { handlers }] of modules) {
    const declared = (handlers.schedules ?? []).map(({ name, cron, timeZone }) => ({
      name,
      cron,
      timeZone,
    }));
    const schedules = yield* decodeSchedules(declared).pipe(
      Effect.mapError(
        ({ message }) =>
          new InvalidRelease({ message: `Invalid schedules in ${module}. ${message}` }),
      ),
    );
    for (const schedule of schedules) owned.push({ module, ...schedule });
  }
  return owned;
});

/** Builds everything one release can do. The result holds no request data and can be reused. */
export const openRelease = Effect.fnUntraced(function* (options: ReleaseOptions) {
  const {
    db,
    queue,
    environment,
    files,
    limiter,
    images,
    moduleSecret,
    secrets,
    savedSecrets,
    site,
    hostModules = [],
    problems = Effect.succeed([]),
  } = options;
  // Anyone could compute keys made from an empty secret.
  if (moduleSecret.length < 32)
    return yield* new InvalidRelease({
      message:
        "This environment's module secret is missing or shorter than 32 characters. Set MODULE_SECRET to the saved one.",
    });
  const database = openDatabase(db);
  const jobs = makeJobs({
    database,
    queue,
    schedules: () => schedules,
  });
  const asked = new Set<string>();
  const core = coreServices({
    database,
    jobs,
    environment,
    files,
    limiter,
    images,
    moduleSecret,
    secrets,
    savedSecrets,
    asked,
    site,
  });
  const entry = (module: RuntimeModule, settings: JsonObject = {}): ModuleEntry => ({
    module,
    options: settings,
  });
  const loaded: LoadedRelease = yield* loadModules(
    [
      entry(jobsModule(jobs, () => loaded.modules, problems)),
      entry(teamModule),
      entry(
        studioModule(
          () => loaded.modules,
          () => places,
        ),
      ),
      entry(guestsModule),
      entry(limitsModule),
      entry(siteModule, {
        handlers: site.handlers,
        schedules: site.schedules.map((schedule) => ({ ...schedule })),
      }),
      ...options.modules,
      ...hostModules,
    ],
    core,
  );
  const { modules, services } = loaded;
  const places: readonly Place[] = yield* layOut(modules, {
    site: options.modules.map(({ module }) => module.name),
    runtime: ["jobs", ...hostModules.map(({ module }) => module.name), "team"],
  });
  const schedules = yield* ownedSchedules(modules);
  const deliver = (job: QueuedJob, visit: Visit) =>
    jobs.deliver(
      job,
      (message, attempt) =>
        arrive(runJob(modules, message, { id: message.id, attempt }), database, services, visit),
      (message, failure) => arrive(jobGaveUp(modules, message, failure), database, services, visit),
    );

  return {
    permissions: [...modules.values()].flatMap(({ module }) =>
      Object.entries(module.permissions).map(([name, { label, help, needs, includes }]) => ({
        id: `${module.name}.${name}`,
        label,
        ...(help !== undefined && { help }),
        ...(needs !== undefined && { needs: `${module.name}.${needs}` }),
        ...(includes !== undefined && { includes }),
      })),
    ),
    /** Runs other Runtime code as if it belonged to this module. */
    within: <A, E>(
      module: string,
      effect: Effect.Effect<A, E, CoreServices | InvocationServices>,
      visit: Visit & { readonly staff?: StaffMember | null },
    ): Effect.Effect<A, E> =>
      arrive(
        Effect.provideContext(effect, Context.merge(services, core(module))),
        database,
        services,
        visit,
      ),
    prepare: (release: PreparedRelease) => prepareModules(db, modules, release),
    /** The settings that no module has read. Modules read theirs when a release starts. */
    unread: (settings: readonly string[]) => settings.filter((name) => !asked.has(name)),
    /** Removes what only earlier releases needed. Call it for the live release. */
    settle: () => settleModules(modules),
    /** Runs what is due and picks up any schedule this release adds, changes or removes. */
    tick: jobs.tick,
    invoke: (call: ModuleCall, visit: Visit): Effect.Effect<Json, Error> =>
      arrive(invokeSite(modules, call), database, services, {
        ...visit,
        credentials: call.credentials,
      }),
    request: (
      module: string,
      request: Request,
      visit: Visit & { readonly credentials?: Credentials | undefined },
    ): Effect.Effect<Response, Error> =>
      arrive(requestSite(modules, module, request), database, services, visit),
    webhook: (request: Request, visit: Visit): Effect.Effect<Response, Error> =>
      arrive(receiveWebhook(modules, request), database, services, {
        ...visit,
        credentials: { address: request.headers.get("CF-Connecting-IP") ?? undefined },
      }),
    /** Sends one message now. Missing if no module provides email. */
    email: Option.getOrUndefined(Context.getOption(services, Email))?.deliver,
    findStaffOperation: (path: string) => findStaffOperation(modules, path),
    runStaff: <A>(
      effect: Effect.Effect<A, Error, InvocationServices>,
      visit: Visit & { readonly staff: StaffMember },
    ): Effect.Effect<A, Error> => arrive(effect, database, services, visit),
    /** Keeps a job until a release is live to run it. */
    hold: jobs.hold,
    /** `false` asks the queue to try again. */
    deliver,
    /** For a queue that has lost its messages. Staff can then run each job again. */
    abandonRetries: (visit: Visit) =>
      Effect.flatMap(
        jobs.retrying,
        Effect.forEach((job) => deliver(job, visit), { discard: true }),
      ),
  };
});

export type Release = Effect.Success<ReturnType<typeof openRelease>>;
