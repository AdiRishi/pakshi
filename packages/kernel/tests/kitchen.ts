import type { SiteDefinition } from "@repo/definition";
import { call, calls } from "@repo/module/contract";
import { dispatcherOf, migrate } from "@repo/module/host";
import { Call, Database, Jobs, Refusal, type SiteStorage } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import {
  addRelease,
  jobMigrations,
  activateRelease,
  releaseMigrations,
  runTaken,
  type Taken,
  takeJobs,
  tick,
  whenLiveOf,
} from "../src/index.ts";
import { inObject } from "./site-object.ts";

/** A module with one table, one rule and one job, as small as a module can be. */
const Orders = calls(
  call("kitchen.order", {
    input: { dish: Schema.String },
    output: Schema.Struct({ left: Schema.Int }),
  }),
);
const Work = calls(call("kitchen.cook", { input: { dish: Schema.String }, output: Schema.Void }));

const cookJob = call("kitchen.cook", { input: { dish: Schema.String }, output: Schema.Void });

const definition: SiteDefinition = {
  format: 4,
  name: "A kitchen",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

/** Starts the kernel with a queue that the test empties itself. */
export const openKitchen = () => inObject(open);

async function open(storage: SiteStorage) {
  const cooked: string[] = [];
  let broken = false;
  const later: Effect.Effect<void>[] = [];

  const kernel = Layer.mergeAll(Jobs.layer).pipe(Layer.provideMerge(Database.layer(storage)));
  const handlers = Layer.mergeAll(
    Orders.toLayer(
      Effect.gen(function* () {
        const { sql, batch, guard } = yield* Database;
        const jobs = yield* Jobs;
        return {
          "kitchen.order": Effect.fnUntraced(
            function* ({ dish }) {
              yield* batch([
                sql`INSERT INTO kitchen_orders (dish) VALUES (${dish})`,
                yield* jobs.save(cookJob, { dish }),
                guard(
                  "kitchen full",
                  sql`SELECT 1 WHERE (SELECT count(*) FROM kitchen_orders) > 3`,
                ),
              ]);
              const [row] = yield* sql<{ n: number }>`SELECT count(*) AS n FROM kitchen_orders`;
              return { left: 3 - (row?.n ?? 0) };
            },
            Effect.catchTags({
              RuleBroken: ({ rule }) => Effect.fail(new Refusal({ code: "full", message: rule })),
              SqlError: Effect.die,
            }),
          ),
        };
      }),
    ),
    Work.toLayer({
      "kitchen.cook": ({ dish }) =>
        broken
          ? Effect.die(new Error("The stove is off."))
          : Effect.sync(() => void cooked.push(dish)),
    }),
  );
  const context = await Effect.runPromise(
    Effect.scoped(Layer.build(handlers.pipe(Layer.provideMerge(kernel)))),
  );
  const run = <A, E>(effect: Effect.Effect<A, E, never>) =>
    inObject(() => Effect.runPromise(effect));
  const during = <A, E>(effect: Effect.Effect<A, E, Call | Database | Jobs>) =>
    run(
      effect.pipe(
        Effect.provideService(Call, {
          release: { number: 1, definition },
          extension: null,
          files: [],
          visitor: null,
          staff: null,
          pressedBy: null,
          actor: "business",
          run: null,
          onlyReads: false,
          rememberGuest: () => undefined,
          after: (work) => void later.push(work),
        }),
        Effect.provide(context),
      ),
    );

  await during(
    migrate([
      { module: "releases", migrations: releaseMigrations },
      { module: "jobs", migrations: jobMigrations },
      {
        module: "kitchen",
        migrations: [["CREATE TABLE kitchen_orders (dish TEXT NOT NULL) STRICT"]],
      },
    ]),
  );
  await during(Effect.flatMap(addRelease(definition), activateRelease));
  const whenLive = whenLiveOf([
    { id: "quiet", migrations: [] },
    {
      id: "kitchen",
      migrations: [],
      whenLive: ({ name }) =>
        broken
          ? Effect.die(new Error("The sign is stuck."))
          : Effect.sync(() => void cooked.push(`sign for ${name}`)),
    },
  ]);
  const site = dispatcherOf([Orders]);
  const work = dispatcherOf([Work]);
  const take = (life = "one") => during(takeJobs(life, 10));
  const finish = (job: Taken) =>
    during(
      runTaken(job, (name, payload) =>
        name === whenLive.job ? whenLive.run(payload) : work.run(name, payload),
      ),
    );
  return {
    cooked,
    breakStove: (value: boolean) => (broken = value),
    ask: async (tag: string, payload: { readonly [key: string]: string | number }) => {
      const answer = await during(site.answer(tag, payload));
      for (const work of later.splice(0)) await run(work);
      return answer;
    },
    activate: async (number: number) => {
      await during(Effect.flatMap(whenLive.save, (jobs) => activateRelease(number, jobs)));
      for (const next of later.splice(0)) await run(next);
    },
    /** What waits, the oldest first. */
    waiting: () =>
      inObject(({ sql }) =>
        sql.exec("SELECT id, name, payload, attempts FROM pakshi_jobs ORDER BY rowid").toArray(),
      ),
    take,
    finish,
    /** Does what is due, as one life of the object. */
    work: async (life = "one") => {
      for (const job of await take(life)) await finish(job);
    },
    /** Wants the same dish under the same key, in place of the one before. */
    askAgain: (dish: string) =>
      during(
        Effect.flatMap(Jobs, (jobs) => Effect.flatten(jobs.save(cookJob, { dish }, { key: "a" }))),
      ),
    tick: (...schedules: Parameters<typeof tick>[0]) => during(tick(schedules)),
    /** Does something with the kernel's services, as part of no call of the site. */
    run: during,
    rows: (statement: string) => inObject(({ sql }) => sql.exec(statement).toArray()),
  };
}
