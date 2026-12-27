import { type Json } from "@repo/definition/wire";
import {
  isOfLaterRelease,
  leaveToRelease,
  releaseOf,
  runTaken,
  takeJobs,
  type Taken,
  tick,
} from "@repo/kernel";
import { dispatcherOf, never, runHandler, sendJob, tellJob } from "@repo/module/host";
import { Call, log, ModuleFailed, type SiteStorage, tellSoon } from "@repo/module/runtime";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";

import { calling, Host } from "./calling.ts";
import { faultOfAdded, installed, modules, whenLive } from "./modules.ts";

const jobs = dispatcherOf(
  modules.flatMap(({ jobs }) => jobs ?? []),
  modules.flatMap(({ work }) => work ?? []),
);
const run = (name: string, payload: Json) => {
  if (name === whenLive.job) return whenLive.run(payload);
  // A site that takes a module out wants nothing more from it. One whose modules can't start does.
  if (!jobs.has(name) && faultOfAdded === null)
    return log.warning("A job was left by a module that the site doesn't add any more");
  return jobs.run(name, payload);
};

/** Saves a job for each schedule that is due. Before the first release is live there is none. */
export const startSchedules = calling(
  { actor: "business" },
  Effect.gen(function* () {
    const { definition } = (yield* Call).release;
    const schedules = yield* Effect.forEach((yield* installed).parts, ({ id, schedules: say }) =>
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
    yield* tick(schedules.flat());
  }),
).pipe(Effect.catchTag("Refusal", () => Effect.void));

/**
 * One attempt of a job, for the live release or for a newer one that saved it. A later release can have
 * a module that this version of the Runtime lacks, also if somebody went back from it.
 */
export const runJob = (job: Taken) =>
  Effect.gen(function* () {
    const isKnown = jobs.has(job.name) || job.name === whenLive.job;
    if (!isKnown && (yield* isOfLaterRelease(job))) return yield* leaveToRelease(job);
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
const pause = 60_000;

const minimum = (sql: SiteStorage["sql"], query: string, ...values: readonly number[]) =>
  sql.exec<{ at: number | null }>(query, ...values).toArray()[0]?.at ?? Infinity;

/** The next moment at which there is something to do, out of what the tables say and nothing else. */
function nextIn({ sql }: SiteStorage, { after }: { readonly after: number }) {
  const due = minimum(
    sql,
    "SELECT min(due_at) AS at FROM pakshi_jobs WHERE due_at > ? AND due_at < ?",
    after,
    never,
  );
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
        `SELECT 1 FROM pakshi_jobs WHERE is_running = 1
         UNION ALL SELECT 1 FROM pakshi_jobs WHERE due_at <= ? LIMIT 1`,
        after,
      )
      .toArray().length > 0;
  const now = Date.now();
  return Math.min(due, planned, isBusy ? now + beat : Infinity, isStuck ? now + pause : Infinity);
}

interface Surroundings {
  readonly storage: SiteStorage;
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
  /** For a site on Pakshi Cloud, whose code can be anything. `Infinity` for no limit. */
  readonly mostAMinute: number;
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
  let begun = { minute: 0, site: 0, pakshi: 0, services: 0 };

  function roomsNow() {
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== begun.minute) begun = { minute, site: 0, pakshi: 0, services: 0 };
    const [one, both] = [site.mostAMinute - forTheOther, site.mostAMinute];
    return {
      secret: { places: places.secret, left: Infinity },
      pakshi: { places: places.pakshi, left: one - begun.pakshi },
      site: { places: places.site, left: one - begun.site },
      both: { places: places.both, left: both - begun.site - begun.pakshi },
      services: { places: places.aService, left: both - begun.services },
    };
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
    const taken = await site.run(takeJobs(roomsNow()).pipe(Effect.orDie));
    for (const job of taken) {
      if (job.secret === null) begun[kindOf(job)] += 1;
      site.waitUntil(doOne(job, woken));
    }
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
