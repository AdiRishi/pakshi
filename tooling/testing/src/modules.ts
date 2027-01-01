import type { SiteDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import {
  activityModule,
  activateRelease,
  addRelease,
  allBackupRules,
  deliver,
  findRelease,
  jobsModule,
  limitsModule,
  releasesModule,
  siteModule,
  tick,
  webhooksModule,
} from "@repo/kernel";
import { dispatcherOf, type JobMessage, migrate, tellJob } from "@repo/module/host";
import {
  asStaff,
  Call,
  Database,
  Events,
  Jobs,
  Limits,
  Modules,
  Site,
  Studio,
  type Module,
  type Refusal,
  type Release,
  transaction,
  type SiteStorage,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Struct from "effect/Struct";

import { backUpSite } from "./back-up.ts";
import { atTime } from "./clock.ts";
import { currentTest } from "./current-test.ts";
import { openObject } from "./site-object.ts";

type Kernel = Database | Events | Jobs | Limits | Modules | Site | Studio;
type Caller = Partial<Omit<Call["Service"], "after" | "release">> & {
  /** The number of a release that isn't live. */
  readonly release?: number;
};

/** A call or an operation, by its name and its schemas. */
interface AnyCall {
  readonly _tag: string;
  readonly payloadSchema: { readonly Type: unknown };
  readonly successSchema: { readonly Type: unknown };
}

interface Options<Services, E> {
  readonly modules: readonly Module<NoInfer<Services> | Kernel>[];
  /** The modules, and what stands for the ones that aren't here. Some need the storage itself. */
  readonly layer:
    | Layer.Layer<Services, E, Kernel>
    | ((storage: SiteStorage) => Layer.Layer<Services, E, Kernel>);
  readonly definition: SiteDefinition;
  /** Checks that span transactions before the final switch. */
  readonly activateWith?: <R>(
    switchRelease: Effect.Effect<void, Refusal, R>,
  ) => Effect.Effect<void, Refusal, R | Call | Database>;
  /** Where visitors open the site. */
  readonly address?: string;
  /** Answers what a module asks the site's own code. Without it, there is none. */
  readonly site?: {
    readonly send: (request: Request) => Promise<Response>;
  };
  /** Who asks, if a test doesn't say it. */
  readonly caller?: Omit<Caller, "release">;
  /** A clock that the test moves. */
  readonly clock?: { now: number };
  /** Reuse a site object when restarting its services. */
  readonly inObject?: ReturnType<typeof openObject>;
  /** Stands between the modules and the database, to watch it or to cut it off. */
  readonly storage?: (real: SiteStorage) => SiteStorage;
  /** Return false to leave due jobs for the scheduler. A simulated interruption also keeps them. */
  readonly beforeSending?: () => void | false;
  /** Does each job twice at the same moment, as after an object that ended in the middle of one. */
  readonly twice?: boolean;
  /** Hears of a job that would be tried again. Without it, the test fails. */
  readonly onFailedJob?: (message: JobMessage) => void;
}

const siteJob = "site.run";
const SiteJob = Schema.Struct({
  handler: Schema.String,
  input: Schema.Record(Schema.String, Schema.Json),
});
const readSiteJob = Schema.decodeUnknownSync(SiteJob);
const readSaved = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    payload: Schema.fromJsonString(Schema.Json),
    payload_version: Schema.String,
    secret: Schema.NullOr(Schema.String),
  }),
);

/**
 * Starts some modules in a site's object with its real database, as the Runtime does, and a queue
 * that a test empties. The site owns its services until the test finishes or setup fails.
 * Use `await using` to close it before resetting storage during a test.
 */
export async function openModules<Services, E>(options: Options<Services, E>) {
  const test = currentTest.getStore();
  if (!test) throw new Error("Open a site inside a test.");
  const inObject = options.inObject ?? openObject();
  const scope = Scope.makeUnsafe();
  let closing: Promise<void> | undefined;
  const close = (exit: Exit.Exit<void, unknown>) =>
    (closing ??= inObject(() => Effect.runPromise(Scope.close(scope, exit))));

  const controller = new AbortController();
  const setup = Promise.withResolvers<void>();
  test.onTestFinished(async ({ signal, task }) => {
    if (closing) return closing;
    const failed = task.result?.state === "fail";
    // A blocked acquisition must be interrupted in its own object's I/O context.
    if (signal.aborted || failed) await inObject(() => controller.abort());
    await setup.promise;
    await close(failed ? Exit.fail(task.result?.errors) : Exit.void);
  });
  try {
    const site = await startModules(options, inObject, scope, controller.signal);
    return { ...site, [Symbol.asyncDispose]: () => close(Exit.void) };
  } catch (error) {
    await close(Exit.fail(error));
    throw error;
  } finally {
    setup.resolve();
  }
}

async function startModules<Services, E>(
  {
    modules,
    layer,
    definition,
    address = "https://site.example",
    site,
    caller,
    clock,
    storage = (real) => real,
    activateWith = transaction,
    beforeSending,
    twice = false,
    onFailedJob = ({ name }) => {
      throw new Error(`The job ${name} failed.`);
    },
  }: Options<Services, E>,
  inObject: ReturnType<typeof openObject>,
  scope: Scope.Scope,
  signal: AbortSignal,
) {
  const now = () => clock?.now ?? Date.now();
  const queue: JobMessage[] = [];
  const events: { readonly name: string; readonly event: (typeof SiteJob.Type)["input"] }[] = [];

  const kernel = Events.layer.pipe(
    Layer.provideMerge(Jobs.layer({ secret: Redacted.make("secret"), begin: null })),
    Layer.provideMerge(
      Layer.mergeAll(
        Modules.layer(modules, { areAll: false }),
        Limits.layer(Redacted.make("secret")),
        Studio.layer("https://studio.example"),
        site
          ? Site.layer({ ...site, address })
          : Layer.succeed(Site, {
              address,
              run: () => Effect.die(new Error("No handler runs here. Read `events`.")),
            }),
      ),
    ),
  );
  const context: Context.Context<Services | Kernel> = await inObject((real) => {
    const used = storage(real);
    return Effect.runPromise(
      Layer.buildWithScope(
        ("pipe" in layer ? layer : layer(used)).pipe(
          Layer.provideMerge(kernel),
          Layer.provideMerge(Database.layer(used)),
        ),
        scope,
      ),
      { signal },
    );
  });
  /** Runs something that belongs to no call. */
  const run = <A, E2>(work: Effect.Effect<A, E2, Services | Kernel>) => {
    const ready = Effect.provideContext(work, context);
    return inObject(() => Effect.runPromise(clock ? atTime(now, ready) : ready, { signal }));
  };

  // Module tests choose their own dependencies, including ones absent from the site definition.
  const selected = modules.map((module) => Struct.omit(module, ["installWhen"]));
  const installed = [
    releasesModule,
    jobsModule,
    limitsModule,
    activityModule,
    webhooksModule,
    ...selected,
  ];
  await run(migrate(installed, definition));

  /**
   * Puts the jobs that are due into `queue`, where a test sees them and does them one by one. `false`
   * if `beforeSending` keeps them where they are.
   */
  const collect = async () => {
    try {
      if (beforeSending?.() === false) return false;
    } catch {
      return false;
    }
    const due = await inObject(({ sql }) =>
      sql.exec("DELETE FROM pakshi_jobs WHERE due_at <= ? RETURNING *", now()).toArray(),
    );
    const { openSecret } = Context.get(context, Jobs);
    for (const row of due.toSorted(
      (one, other) => Number(one["due_at"]) - Number(other["due_at"]),
    )) {
      const { id, name, payload, secret, payload_version } = readSaved(row);
      // The Runtime has a module for it, which looks at all others.
      if (name === tellJob._tag) continue;
      queue.push({
        payloadVersion: payload_version,
        id,
        name,
        payload: secret === null ? payload : openSecret(secret),
        ...(secret !== null && { shown: payload }),
      });
    }
    return true;
  };

  let live: Release;
  /** Runs something for one caller, and then what it left for later. */
  const during = async <A, E2>(
    work: Effect.Effect<A, E2, Services | Kernel | Call>,
    { release: number, ...as }: Caller = {},
  ) => {
    const later: Effect.Effect<void>[] = [];
    const given = { ...caller, ...as };
    const call = Call.of({
      release: number === undefined ? live : await run(findRelease(number)),
      extension: null,
      files: [],
      visitor: null,
      staff: null,
      pressedBy: null,
      run: null,
      onlyReads: false,
      rememberGuest: () => undefined,
      actor: "business",
      browser: given.visitor ?? null,
      ...given,
      ...(given.staff && asStaff(given.staff)),
      after: (next) => void later.push(next),
    });
    const result = await run(Effect.provideService(work, Call, call));
    for (const next of later) await run(next);
    await collect();
    return result;
  };

  /** Stores a release that the database fits. The live one goes on. */
  const prepare = (next: SiteDefinition) =>
    run(
      Effect.forEach([siteModule, ...modules], (one) => one.prepare?.(next) ?? Effect.void).pipe(
        Effect.andThen(addRelease(next)),
      ),
    );
  const activate = async (number: number) => {
    const { definition: next } = await run(findRelease(number));
    const switchRelease = Effect.gen(function* () {
      const statements = yield* Effect.forEach(
        modules,
        (one) => one.goesLive?.(next, live?.definition) ?? Effect.succeed([]),
      );
      yield* activateRelease(number, statements.flat());
    }).pipe(Effect.catchTag("SqlError", Effect.die));
    await during(activateWith(switchRelease), { release: number });
    live = await run(findRelease("live"));
  };
  const release = async (next: SiteDefinition) => activate(await prepare(next));
  await release(definition);

  const calls = dispatcherOf(
    modules.flatMap((one) => [one.calls ?? [], one.staff ?? []].flat()),
    modules.flatMap((one) => one.operations ?? []),
  );
  const jobs = dispatcherOf(
    modules.flatMap((one) => one.jobs ?? []),
    modules.flatMap((one) => one.work ?? []),
  );

  /** One attempt of one job. `false` means that there will be another one. */
  const deliverOne = (message: JobMessage, attempts = 1) =>
    during(
      Effect.map(deliver({ message, attempts }, jobs.run), (outcome) => outcome !== "retrying"),
    );

  /** Does the next thing in the queue, and says whether there was one. */
  const work = async () => {
    const message = queue.shift();
    if (!message) return false;
    if (message.name === siteJob) {
      const { handler, input } = readSiteJob(message.payload);
      events.push({ name: /^event:([^:]+):/u.exec(handler)?.[1] ?? handler, event: input });
      return true;
    }
    const ends = await Promise.allSettled(
      (twice ? [message, message] : [message]).map((arriving) => deliverOne(arriving)),
    );
    if (!ends.every((end) => end.status === "fulfilled" && end.value)) onFailedJob(message);
    return true;
  };
  /** Does all that is due, and what that adds. */
  const settle = async () => {
    await collect();
    while (await work());
  };

  const rows = (statement: string, ...values: readonly (string | number | null)[]) =>
    inObject(({ sql }) =>
      sql.exec<Record<string, string | number | null>>(statement, ...values).toArray(),
    );
  /** Moves the clock, and does each job when it is due. */
  const advanceTo = async (time: number) => {
    if (!clock) throw new Error("Give openModules a clock that it can move.");
    for (;;) {
      // Nothing more happens after the moment in which a test stops the site.
      if (!(await collect())) return;
      await settle();
      const [saved] = await rows("SELECT min(due_at) AS at FROM pakshi_jobs");
      const due = saved?.["at"] ?? null;
      if (due === null || Number(due) > time) break;
      clock.now = Math.max(clock.now, Number(due));
    }
    clock.now = time;
    await settle();
  };

  return {
    context,
    inObject,
    queue,
    backUp: async (except: readonly string[], { runAfterwards = false } = {}) => {
      const afterwards = runAfterwards ? allBackupRules(installed).afterwards : [];
      const restore = await backUpSite(inObject, now, except, afterwards);
      return async () => {
        queue.length = 0;
        await restore();
      };
    },
    /** What the site's handlers would have heard, the oldest first. */
    events,
    run,
    prepare,
    activate,
    release,
    during,
    /** Asks as the site or Studio does. */
    ask: (name: string, input: Json, as?: Caller) => during(calls.answer(name, input), as),
    /** Asks for these calls by name, and throws a refusal. `by` is who asks if a call doesn't say it. */
    asking:
      <Calls extends AnyCall>(by?: Caller) =>
      <Name extends Calls["_tag"]>(
        name: Name,
        input: Extract<Calls, { readonly _tag: Name }>["payloadSchema"]["Type"],
        as?: Caller,
      ) =>
        during(
          Effect.map(
            // SAFETY: Every input of a call is JSON already, and `run` checks it.
            calls.run(name, input as Json),
            // SAFETY: Every answer is JSON already, and `run` has checked it.
            (answer) => answer as Extract<Calls, { readonly _tag: Name }>["successSchema"]["Type"],
          ),
          { ...by, ...as },
        ),
    runJob: (name: string, payload: Json) => during(jobs.run(name, payload)),
    deliver: deliverOne,
    work,
    settle,
    advanceTo,
    /** Starts what the clock would start now, and does it. */
    tick: async () => {
      await during(
        tick(
          modules.flatMap((one) => one.schedules?.(live.definition) ?? []),
          modules.flatMap(({ keepsFailures = [] }) => keepsFailures),
        ),
      );
      await settle();
    },
    /** Answers a browser with the handler of some routes, which has the services of `context`. */
    serve:
      (handler: (request: Request, call: Context.Context<Call>) => Promise<Response>) =>
      async (request: Request, as?: Caller) => {
        // What a test sends and what it reads are streams of the test's own request, which the
        // object can't touch. So both cross as bytes.
        const sent = request.body ? await request.arrayBuffer() : null;
        return during(
          Effect.gen(function* () {
            const call = Context.make(Call, yield* Call);
            const clock = yield* Clock.Clock;
            const response = yield* Effect.promise(() =>
              handler(
                sent ? new Request(request, { method: request.method, body: sent }) : request,
                Context.add(call, Clock.Clock, clock),
              ),
            );
            const answered = response.body
              ? yield* Effect.promise(() => response.arrayBuffer())
              : null;
            return new Response(answered, response);
          }),
          as,
        );
      },
    rows,
  };
}
