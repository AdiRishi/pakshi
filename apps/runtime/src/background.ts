import type { DurableObjectStorage } from "@cloudflare/workers-types";
import { minute } from "@repo/definition/time";
import { type Json } from "@repo/definition/wire";
import {
  isOfLaterRelease,
  jobUnavailable,
  leaveToRelease,
  releaseOf,
  runTaken,
  takeJobs,
  type Taken,
  tick,
} from "@repo/kernel";
import { runHandler, sendJob, tellJob } from "@repo/module/host";
import {
  Call,
  log,
  ModuleFailed,
  type SiteStorage,
  tellSoon,
  transaction,
} from "@repo/module/runtime";
import { recordReporting, type ReportingObservation } from "@repo/module/usage";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { isStandalone, type Bound } from "./bindings.ts";
import { calling, Host } from "./calling.ts";
import { installed } from "./modules.ts";

/** Saves a job for each schedule that is due. Before the first release is live there is none. */
export const startSchedules = calling(
  { actor: "business" },
  Effect.gen(function* () {
    const { definition } = (yield* Call).release;
    const { parts } = yield* installed;
    const schedules = yield* Effect.forEach(parts, ({ id, schedules: say }) =>
      Effect.sync(() => say?.(definition) ?? []).pipe(
        // A module by another author must not stop the clock of all others.
        Effect.catchCause((cause) =>
          Effect.as(
            log.error(
              "A module couldn't say what it does at a time",
              new ModuleFailed({
                module: id,
                doing: "schedules",
                hasWaited: false,
                cause: Cause.squash(cause),
              }),
            ),
            [],
          ),
        ),
      ),
    );
    yield* tick(
      schedules.flat(),
      parts.flatMap(({ keepsFailures = [] }) => keepsFailures),
    );
  }),
).pipe(Effect.catchTag("Refusal", () => Effect.void));

/**
 * One attempt of a job, for the live release or for a newer one that saved it. A later release can have
 * a module that this version of the Runtime lacks, also if somebody went back from it.
 */
export const runJob = (job: Taken) =>
  Effect.gen(function* () {
    const { jobs, onActivation, canRun } = yield* installed;
    const isKnown = canRun(job.name, job.payload_version);
    if (!isKnown && (yield* isOfLaterRelease(job))) return yield* leaveToRelease(job);
    const run = (name: string, payload: Json) => {
      if (!isKnown) return jobUnavailable(name);
      return name === onActivation.job ? onActivation.run(payload) : jobs.run(name, payload);
    };
    const release = yield* releaseOf(job);
    yield* calling(
      { actor: "business", run: job.id },
      Effect.tap(runTaken(job, run), (isOver) =>
        // If the email itself fails, the nightly job tries it again.
        isOver && job.name !== tellJob._tag ? tellSoon : Effect.void,
      ),
    ).pipe(Effect.updateService(Host, (host) => ({ ...host, release })));
  }).pipe(
    // The table still has it as running, so it comes due again by itself.
    Effect.catchCause((cause) => log.error("A job could not run", cause)),
  );

/** More would hold up the visitors of the site, whose object does all of it. */
const places = { secret: 10, pakshi: 8, site: 8, both: 10, aService: 2 };
/** Of the jobs that may begin in a minute, so many stay for the other of the two. */
const forTheOther = 50;
const kindOf = ({ name }: Taken) =>
  name === runHandler._tag ? "site" : name === sendJob._tag ? "services" : "pakshi";

/** While a job runs, the object wakes so often, because Cloudflare puts one away that only works. */
const beat = 30_000;
/**
 * One wake starts jobs for so long. Cloudflare gives each a limit for the processor, thirty seconds,
 * and nobody can use more of it than has passed.
 */
const oneWake = 10_000;
/** A schedule that couldn't start is tried again so often. */
const pause = minute;

const minimum = (sql: SiteStorage["sql"], query: string, ...values: readonly number[]) =>
  sql.exec<{ at: number | null }>(query, ...values).toArray()[0]?.at ?? Infinity;

/** The next moment at which there is something to do, out of what the tables say and nothing else. */
function nextIn({ sql }: SiteStorage, { after }: { readonly after: number }) {
  const due = minimum(sql, "SELECT min(due_at) AS at FROM pakshi_jobs WHERE due_at > ?", after);
  const planned = minimum(
    sql,
    "SELECT min(next_at) AS at FROM pakshi_schedules WHERE next_at > ?",
    after,
  );
  const isStuck =
    sql.exec("SELECT 1 FROM pakshi_schedules WHERE next_at <= ? LIMIT 1", after).toArray().length >
    0;
  const isBusy =
    sql
      .exec(
        `SELECT 1 FROM pakshi_jobs WHERE state = 'running'
         UNION ALL SELECT 1 FROM pakshi_jobs WHERE due_at <= ? LIMIT 1`,
        after,
      )
      .toArray().length > 0;
  const now = Date.now();
  return Math.min(due, planned, isBusy ? now + beat : Infinity, isStuck ? now + pause : Infinity);
}

interface Surroundings {
  readonly storage: DurableObjectStorage;
  readonly bound: Bound;
  /** Lets the object do its work then, or earlier. */
  readonly wakeAt: (time: number) => void;
  readonly waitUntil: (work: Promise<unknown>) => void;
  readonly run: <A>(work: Effect.Effect<A, never, BackgroundServices>) => Promise<A>;
  /** Whether there is anything to do now. A site that is closed waits. */
  readonly isOpen: () => boolean;
  /**
   * Whether this is the version of the Runtime that everybody gets. During a deployment, another one
   * answers the new release for a moment, and it can lack a module that a job needs.
   */
  readonly isLive: () => boolean;
}
export type BackgroundServices =
  | Effect.Services<typeof startSchedules>
  | Effect.Services<ReturnType<typeof runJob>>
  | Effect.Services<ReturnType<typeof takeJobs>>;

/**
 * Does the site's work for later, inside its object. Each time that the object wakes for it, it starts
 * what is due and answers at once. The jobs go on by themselves, and every wake has a limit of its own
 * for the processor.
 */
export function openWork(site: Surroundings) {
  const { storage, bound } = site;
  const most = Number(bound.JOBS_A_MINUTE ?? Infinity);
  const take = Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis;
    const window = Math.floor(at / minute);
    const empty = { window, site: 0, pakshi: 0, services: 0 };
    const known = Number.isFinite(most) ? storage.kv.get<typeof empty>("job-starts") : null;
    const begun = known?.window === window ? known : empty;
    const one = most - forTheOther;
    const taken = yield* takeJobs(
      {
        secret: { places: places.secret, left: Infinity },
        pakshi: { places: places.pakshi, left: one - begun.pakshi },
        site: { places: places.site, left: one - begun.site },
        both: { places: places.both, left: most - begun.site - begun.pakshi },
        services: { places: places.aService, left: most - begun.services },
      },
      at,
    );
    if (Number.isFinite(most) && taken.length) {
      for (const job of taken) if (job.secret === null) begun[kindOf(job)] += 1;
      storage.kv.put("job-starts", begun);
    }
    return { taken, at };
  }).pipe(transaction, Effect.orDie);

  async function report(at: number, amount: number) {
    const rows: ReportingObservation[] = [{ kind: "jobs", at, amount }];
    try {
      if (isStandalone(bound)) recordReporting(storage.sql, rows);
      else await bound.HOSTED_REPORTING?.record(rows);
    } catch (error) {
      await site.run(log.warning("Couldn't record Runtime job starts", error));
    }
  }

  /**
   * Has to run after everything that can have saved a job. Whoever got an answer keeps it, also if
   * this fails, and the next wake tries again.
   */
  function plan() {
    let next = Date.now() + beat;
    try {
      if (!site.isOpen()) return;
      next = nextIn(site.storage, { after: -Infinity });
    } catch (error) {
      site.waitUntil(site.run(log.error("Nobody knows when the next job is due", error)));
    }
    site.wakeAt(next);
  }

  /** Starts the jobs that are due and fit in, and says when to come again. */
  async function start(woken: number) {
    if (!site.isLive()) return Date.now();
    const { taken, at } = await site.run(take);
    if (taken.length) site.waitUntil(report(at, taken.length));
    for (const job of taken) site.waitUntil(doOne(job, woken));
    return nextIn(site.storage, { after: Date.now() });
  }

  /** The next job takes its place, without an alarm in between as long as this wake is young. */
  async function doOne(job: Taken, woken: number) {
    try {
      await site.run(runJob(job));
    } finally {
      if (site.isOpen() && Date.now() - woken < oneWake)
        await start(woken).then(site.wakeAt, () => plan());
      else plan();
    }
  }

  async function wake() {
    if (!site.isOpen()) return Infinity;
    // The alarm wakes the live one.
    if (!site.isLive()) return Date.now();
    await site.run(startSchedules.pipe(Effect.orDie));
    return start(Date.now());
  }

  /** Starts what is due without waiting for the alarm, because somebody looks at a page meanwhile. */
  const begin = () => site.waitUntil(wake().then(site.wakeAt));

  return { plan, wake, begin };
}
