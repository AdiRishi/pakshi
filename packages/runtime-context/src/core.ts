import {
  Caller,
  Database,
  defineJob,
  defineModule,
  Environment,
  Files,
  group,
  handleJob,
  Images,
  Invocation,
  Jobs,
  InvalidInput,
  Limiter,
  operation,
  screen,
  Secrets,
  Site,
  SiteError,
  Staff,
  StaffError,
  staffOperation,
  Users,
  type CoreServices,
  type InvocationServices,
  type StaffMember,
} from "@pakshi/runtime";
import { migrations as jobTables, type JobsRuntime } from "@repo/jobs";
import type { Credentials, Json } from "@repo/protocol";
import { SiteOptions } from "@repo/site-callbacks";
import { eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  images,
  moduleFiles,
  moduleLimiter,
  moduleSecrets,
  visitorNetwork,
  type Bucket,
} from "./host.ts";

/** Each event the site listens to is a job of its own, so staff can see which one failed. */
const siteEvent = (handler: string) => defineJob(handler, Schema.Json);

const callSite = Effect.fnUntraced(function* (handler: string, input: Json) {
  const { callSite: call } = yield* Invocation;
  if (!call) return yield* new SiteError({ message: "The Site Worker is not connected." });
  return yield* Effect.tryPromise({
    try: () => call(handler, input),
    catch: (error) =>
      new SiteError({ message: error instanceof Error ? error.message : String(error) }),
  });
});

const moduleStaff = (module: string): Staff["Service"] => ({
  allows: Effect.fnUntraced(function* (member, permission) {
    const { allows } = yield* Invocation;
    if (!allows)
      return yield* new StaffError({ message: "This host cannot check a member's access here." });
    return yield* Effect.tryPromise({
      try: () => allows(member, `${module}.${permission}`),
      catch: (error) =>
        new StaffError({ message: error instanceof Error ? error.message : String(error) }),
    });
  }),
});

/** Runs the site's own handlers for events and schedules, as background jobs. */
export const siteModule = defineModule({
  name: "site",
  options: SiteOptions,
  make: ({ handlers, schedules }) =>
    Effect.succeed({
      jobs: handlers
        .filter((handler) => handler.startsWith("event:"))
        .map((handler) =>
          handleJob(siteEvent(handler), (job) => Effect.asVoid(callSite(handler, { ...job }))),
        ),
      schedules: schedules.map(({ name, cron, timezone }) => ({
        name,
        cron,
        timezone,
        run: ({ id, attempt, scheduledAt, manual }) =>
          Effect.asVoid(
            callSite("schedule:" + name, {
              id,
              attempt,
              scheduledAt: scheduledAt.toISOString(),
              manual,
            }),
          ),
      })),
    }),
});

const guests = sqliteTable("guests_credentials", { id: text("id").primaryKey() });
const isCredential = Schema.is(Schema.String.check(Schema.isUUID(4)));

/** Only a digest is stored, so a copy of the database holds no usable credential. */
function guestId(credential: string) {
  return Effect.promise(async () => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential));
    return new Uint8Array(digest).toHex();
  });
}

const identifyGuest = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  credential: string | undefined,
) {
  if (!isCredential(credential)) return null;
  const [found] = yield* run(
    db
      .select()
      .from(guests)
      .where(eq(guests.id, yield* guestId(credential))),
  );
  return found?.id ?? null;
});

/** Remembers a browser that has not signed in. */
export const guestsModule = defineModule({
  name: "guests",
  options: Schema.Struct({}),
  migrations: [["CREATE TABLE guests_credentials (id TEXT PRIMARY KEY) STRICT"]],
  make: Effect.fnUntraced(function* () {
    const database = yield* Database;
    return {
      site: {
        issue: operation(
          Schema.Struct({ credential: Schema.NullOr(Schema.String) }),
          Schema.String,
          Effect.fnUntraced(function* ({ credential }) {
            if (credential && (yield* identifyGuest(database, credential))) return credential;
            const issued = crypto.randomUUID();
            yield* database.run(database.db.insert(guests).values({ id: yield* guestId(issued) }));
            return issued;
          }),
        ),
      },
    };
  }),
});

/** Lets the site's own code count what one visitor does, as modules can with `Limiter`. */
export const limitsModule = defineModule({
  name: "limits",
  options: Schema.Struct({}),
  migrations: [],
  make: Effect.fnUntraced(function* () {
    const limiter = yield* Limiter;
    return {
      site: {
        allow: operation(
          Schema.Struct({ name: Schema.NonEmptyString }),
          Schema.Boolean,
          Effect.fnUntraced(function* ({ name }) {
            const { address } = yield* Caller;
            if (address === null)
              return yield* new InvalidInput({
                message: `site.limit("${name}") needs the visitor's address. Pass address: request.headers.get("CF-Connecting-IP") ?? undefined to createClient. A job, an event or a staff action has no visitor to count.`,
              });
            return yield* limiter.allow(JSON.stringify([name, address]));
          }),
        ),
      },
    };
  }),
});

const JobReport = Schema.Struct({
  failures: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      module: Schema.String,
      name: Schema.String,
      status: Schema.Literals(["retrying", "failed"]),
      attempts: Schema.Int,
      error: Schema.String,
      failedAt: Schema.String,
    }),
  ),
  schedules: Schema.Array(
    Schema.Struct({
      module: Schema.String,
      name: Schema.String,
      cron: Schema.String,
      timezone: Schema.String,
      nextAt: Schema.NullOr(Schema.String),
      lastAt: Schema.NullOr(Schema.String),
    }),
  ),
});

/** The group that jobs and workflows share. */
export const activity = {
  label: { en: "Activity", fr: "Activité" },
  icon: "calendar",
} as const;

export const jobsModule = (jobs: JobsRuntime) =>
  defineModule({
    name: "jobs",
    options: Schema.Struct({}),
    migrations: jobTables,
    permissions: {
      read: {
        label: { en: "See background jobs", fr: "Voir les tâches en arrière-plan" },
        help: {
          en: "See the schedule and the reason a job failed.",
          fr: "Voir le planning et la raison d'un échec.",
        },
      },
      manage: {
        label: { en: "Manage background jobs", fr: "Gérer les tâches en arrière-plan" },
        help: {
          en: "Run a job now, and retry or dismiss one that failed.",
          fr: "Lancer une tâche, et relancer ou écarter une tâche en échec.",
        },
        needs: "read",
      },
    },
    make: () =>
      Effect.succeed({
        studio: [
          group("activity", activity, [
            screen("/activity/jobs", { label: { en: "Jobs", fr: "Tâches" }, permission: "read" }),
          ]),
        ],
        staff: {
          list: staffOperation({
            permission: "read",
            input: Schema.Struct({ before: Schema.optionalKey(Schema.String) }),
            output: JobReport,
            run: ({ before }) => jobs.report(before),
          }),
          retry: staffOperation({
            permission: "manage",
            input: Schema.Struct({ id: Schema.String }),
            output: Schema.Struct({ retried: Schema.Boolean }),
            run: ({ id }) => Effect.map(jobs.retry(id), (retried) => ({ retried })),
          }),
          dismiss: staffOperation({
            permission: "manage",
            input: Schema.Struct({ id: Schema.String }),
            output: Schema.Struct({ dismissed: Schema.Boolean }),
            run: ({ id }) => Effect.map(jobs.dismiss(id), (dismissed) => ({ dismissed })),
          }),
          run: staffOperation({
            permission: "manage",
            input: Schema.Struct({
              module: Schema.String,
              name: Schema.String,
              /** The job's ID. Send the same one again after a lost reply. */
              id: Schema.String.check(Schema.isUUID(4)),
            }),
            output: Schema.Struct({ started: Schema.Boolean }),
            run: ({ module, name, id }) =>
              Effect.map(jobs.runNow(module, name, id), (started) => ({ started })),
          }),
        },
      }),
  });

interface CoreOptions {
  readonly database: Database["Service"];
  readonly jobs: JobsRuntime;
  readonly environment: Environment["Service"];
  readonly files: Bucket;
  readonly limiter: RateLimit;
  readonly images: Pick<ImagesBinding, "input">;
  readonly secrets: Readonly<Record<string, string>>;
  readonly site: SiteOptions;
}

/** The services every module can use, scoped to that module where it matters. */
export function coreServices({
  database,
  jobs,
  environment,
  files,
  limiter,
  images: imagesBinding,
  secrets,
  site,
}: CoreOptions) {
  const handlers = new Set(site.handlers);
  const siteJobs = jobs.forModule("site");
  const siteService: Site["Service"] = {
    handles: (handler) => handlers.has(handler),
    call: (handler, input) =>
      handlers.has(handler)
        ? callSite(handler, input)
        : Effect.fail(new SiteError({ message: `The site has no ${handler} handler.` })),
    event: (handler, payload, key) =>
      handlers.has(handler)
        ? Effect.map(siteJobs.save(siteEvent(handler), payload, { key }), (statement) => [
            statement,
          ])
        : Effect.succeed([]),
  };
  return (module: string): Context.Context<CoreServices> =>
    Context.make(Database, database).pipe(
      Context.add(Environment, environment),
      Context.add(Site, siteService),
      Context.add(Files, moduleFiles(files, module)),
      Context.add(Images, images(imagesBinding)),
      Context.add(Limiter, moduleLimiter(limiter, environment.id, module)),
      Context.add(Secrets, moduleSecrets(secrets, module, environment.mode)),
      Context.add(Staff, moduleStaff(module)),
      Context.add(Jobs, jobs.forModule(module)),
    );
}

/** One request, queue message or cron run. */
export interface Arrival {
  readonly waitUntil: (work: Promise<unknown>) => void;
  readonly callSite: Invocation["Service"]["callSite"];
  /** Only a host that keeps staff accounts can answer. */
  readonly allows?: Invocation["Service"]["allows"];
  readonly credentials?: Credentials | undefined;
  readonly staff?: StaffMember | null;
}

const logged = (work: Effect.Effect<void>) =>
  Effect.catchCause(work, (cause) =>
    Effect.sync(() => console.error(`Follow-up work failed: ${Cause.pretty(cause)}`)),
  );

/** Supplies what belongs to this arrival alone, then finishes its follow-up work. */
export const arrive = <A, E>(
  effect: Effect.Effect<A, E, InvocationServices>,
  database: Database["Service"],
  services: Context.Context<never>,
  { waitUntil, callSite: call, allows = null, credentials = {}, staff = null }: Arrival,
): Effect.Effect<A, E> =>
  Effect.gen(function* () {
    const { cookie, guest, address } = credentials;
    const users = Context.getOption(services, Users);
    const later: Effect.Effect<void>[] = [];
    let finished = false;
    const after = (work: Effect.Effect<void>) => {
      if (finished) throw new Error("This arrival has already finished, so its work cannot run.");
      later.push(work);
    };
    // Follow-up work can add more. It runs in the next round, once what this round saves is there.
    const finish = Effect.gen(function* () {
      while (later.length)
        yield* Effect.forEach(later.splice(0), logged, { concurrency: "unbounded", discard: true });
      finished = true;
    });
    const caller = {
      staff,
      address: address === undefined ? null : visitorNetwork(address),
      guest: yield* Effect.cached(Effect.orDie(identifyGuest(database, guest))),
      user: yield* Effect.cached(
        cookie && Option.isSome(users) ? users.value.current(cookie) : Effect.succeed(null),
      ),
    };
    return yield* effect.pipe(
      Effect.provideService(Caller, caller),
      Effect.provideService(Invocation, { callSite: call, allows, after }),
      Effect.ensuring(Effect.sync(() => waitUntil(Effect.runPromise(finish)))),
    );
  });
