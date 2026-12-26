import { type Json } from "@repo/definition/wire";
import { runTaken, takeJobs, type Taken, tick } from "@repo/kernel";
import { dispatcherOf } from "@repo/module/host";
import { Call, type SiteStorage } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { calling } from "./calling.ts";
import { modules, whenLive } from "./modules.ts";

const jobs = dispatcherOf(
  modules.flatMap(({ jobs }) => jobs ?? []),
  modules.flatMap(({ work }) => work ?? []),
);
const run = (name: string, payload: Json) =>
  name === whenLive.job ? whenLive.run(payload) : jobs.run(name, payload);

/** Saves a job for each schedule that is due. Before the first release is live there is none. */
export const startSchedules = calling(
  { actor: "business" },
  Effect.gen(function* () {
    const { definition } = (yield* Call).release;
    yield* tick(modules.flatMap(({ schedules }) => schedules?.(definition) ?? []));
  }),
).pipe(Effect.catchTag("Refusal", ({ message }) => Effect.logDebug(message)));

/** One attempt of a job, for the live release. */
export const runJob = (job: Taken) =>
  calling({ actor: "business", run: job.id }, runTaken(job, run)).pipe(
    // The table still has it as running, and the next life of the object tries it again.
    Effect.catchCause((cause) => Effect.logError("A job could not run", cause)),
  );

/** More would hold up the visitors of the site, whose object does all of it. */
const mostAtOnce = 10;

/** The object looks after itself so often while a job runs, so that a job outlives its end. */
const beat = 30_000;

/** When something is due that nobody does yet, or `Infinity`. */
function nextDue({ sql }: SiteStorage) {
  const [found] = sql
    .exec<{ at: number | null }>(
      `SELECT min(at) AS at FROM (SELECT min(due_at) AS at FROM pakshi_jobs WHERE runner IS NULL
        UNION ALL SELECT min(next_at) FROM pakshi_schedules)`,
    )
    .toArray();
  return found?.at ?? Infinity;
}

interface Surroundings {
  readonly storage: SiteStorage;
  /** Names this life of the object. */
  readonly life: string;
  /** Lets the object do its work then, or never for `null`. */
  readonly wakeAt: (time: number | null) => void;
  readonly waitUntil: (work: Promise<unknown>) => void;
  readonly run: <A>(work: Effect.Effect<A, never, BackgroundServices>) => Promise<A>;
  /** Whether there is anything to do now. A site that is closed waits. */
  readonly isOpen: () => boolean;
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
  let running = 0;
  let nextBeat = 0;
  let begun = { minute: 0, count: 0 };

  function leftOfMinute(now: number) {
    const minute = Math.floor(now / 60_000);
    if (minute !== begun.minute) begun = { minute, count: 0 };
    return site.mostAMinute - begun.count;
  }

  /** Has to run after everything that can have saved a job. */
  function plan() {
    if (!site.isOpen()) return site.wakeAt(null);
    const now = Date.now();
    if (running && nextBeat <= now) nextBeat = now + beat;
    const due = running < mostAtOnce ? nextDue(site.storage) : Infinity;
    const allowed = leftOfMinute(now) > 0 ? 0 : (begun.minute + 1) * 60_000;
    const at = Math.min(Math.max(due, allowed), running ? nextBeat : Infinity);
    site.wakeAt(at === Infinity ? null : at);
  }

  /** Looks at everything anew. */
  function soon() {
    if (site.isOpen()) site.wakeAt(Date.now());
  }

  async function doOne(job: Taken) {
    try {
      await site.run(runJob(job));
    } finally {
      running -= 1;
      plan();
    }
  }

  async function wake() {
    if (!site.isOpen()) return;
    await site.run(startSchedules.pipe(Effect.orDie));
    const room = Math.min(mostAtOnce - running, leftOfMinute(Date.now()));
    const taken = await site.run(takeJobs(site.life, room).pipe(Effect.orDie));
    running += taken.length;
    begun.count += taken.length;
    for (const job of taken) site.waitUntil(doOne(job));
    plan();
  }

  return { plan, soon, wake };
}
