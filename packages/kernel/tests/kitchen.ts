import { type SiteDefinition, siteFormat } from "@repo/definition";
import { call, calls } from "@repo/module/contract";
import { dispatcherOf, migrate } from "@repo/module/host";
import { Call, Database, Jobs, Refusal, type SiteStorage } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import {
  addRelease,
  jobMigrations,
  activateRelease,
  releaseMigrations,
  type Rooms,
  runTaken,
  type Taken,
  takeJobs,
  tick,
  webhooksModule,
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

export const cookJob = call("kitchen.cook", {
  input: { dish: Schema.String },
  output: Schema.Void,
});

const definition: SiteDefinition = {
  format: siteFormat,
  name: "A kitchen",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

/** Starts the kernel, whose jobs the test takes itself. */
export const openKitchen = () => inObject(open);

/** The life of an object. Nothing that it wants to write after its end is saved. */
interface Life {
  /** It ends right after so many more writes. */
  writes: number;
}

const enough = { places: 10, left: Infinity };
export const rooms = {
  secret: enough,
  pakshi: enough,
  site: enough,
  both: enough,
  services: { places: 2, left: Infinity },
};

async function open(real: SiteStorage) {
  const life: Life = { writes: Infinity };
  const sql = new Proxy(real.sql, {
    get: (target, name) =>
      name === "exec"
        ? (query: string, ...values: readonly SqlStorageValue[]) => {
            if (life.writes <= 0) throw new Error("The object has ended.");
            if (/^\s*(?:INSERT|UPDATE|DELETE)/u.test(query)) life.writes -= 1;
            return target.exec(query, ...values);
          }
        : Reflect.get(target, name),
  });
  const storage: SiteStorage = { sql, transactionSync: (work) => real.transactionSync(work) };
  const cooked: string[] = [];
  let broken = false;
  let closedUntil: number | null = null;
  const later: Effect.Effect<void>[] = [];

  const kernel = Layer.mergeAll(Jobs.layer({ secret: Redacted.make("secret"), begin: null })).pipe(
    Layer.provideMerge(Database.layer(storage)),
  );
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
          browser: null,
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
    migrate(
      [
        { id: "releases", migrations: releaseMigrations },
        { id: "jobs", migrations: jobMigrations },
        webhooksModule,
        {
          id: "kitchen",
          migrations: [["CREATE TABLE kitchen_orders (dish TEXT NOT NULL) STRICT"]],
        },
      ],
      definition,
    ),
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
  const take = (most: Partial<Rooms> = {}) => during(takeJobs({ ...rooms, ...most }));
  const finish = (job: Taken) =>
    during(
      runTaken(job, (name, payload) =>
        closedUntil !== null
          ? Effect.die(Object.assign(new Error("It is closed."), { againAt: closedUntil }))
          : name === whenLive.job
            ? whenLive.run(payload)
            : work.run(name, payload),
      ),
    );
  return {
    cooked,
    breakStove: (value: boolean) => (broken = value),
    /** Every job then fails, and says from when it can work. */
    closeUntil: (time: number | null) => (closedUntil = time),
    ask: async (tag: string, payload: { readonly [key: string]: string | number }) => {
      const answer = await during(site.answer(tag, payload));
      for (const work of later.splice(0)) await run(work);
      return answer;
    },
    activate: async (number: number) => {
      await during(
        Effect.flatMap(whenLive.save(undefined), (jobs) => activateRelease(number, jobs)),
      );
      for (const next of later.splice(0)) await run(next);
    },
    /** What waits, the oldest first. */
    waiting: () =>
      inObject(({ sql }) =>
        sql.exec("SELECT id, name, payload, attempts FROM pakshi_jobs ORDER BY rowid").toArray(),
      ),
    take,
    finish,
    /** Does what is due. */
    work: async () => {
      for (const job of await take()) await finish(job);
    },
    life,
    /** Wants a dish later. Under the same key, it takes the place of the one before. */
    order: (dish: string, key?: string) =>
      during(
        Effect.flatMap(Jobs, (jobs) =>
          Effect.flatten(jobs.save(cookJob, { dish }, key === undefined ? {} : { key })),
        ),
      ),
    orderInSecret: (dish: string) =>
      during(Effect.flatMap(Jobs, (jobs) => jobs.saveSecret(cookJob, { dish }, { dish: "?" }))),
    tick: (...schedules: Parameters<typeof tick>[0]) => during(tick(schedules)),
    /** Does something with the kernel's services, as part of no call of the site. */
    run: during,
    rows: (statement: string) => inObject(({ sql }) => sql.exec(statement).toArray()),
  };
}
