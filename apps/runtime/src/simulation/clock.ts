import { Database, type Migrations, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const simulationMigrations: Migrations = [
  [
    `CREATE TABLE simulated_clock (ahead INTEGER NOT NULL) STRICT`,
    `INSERT INTO simulated_clock VALUES (0)`,
  ],
];

const readAhead = rowsOf(Schema.Struct({ ahead: Schema.Finite }));

/** Runs something at the simulated time, which a test can choose and move. */
export const atSimulatedTime = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { sql } = yield* Database;
    const [row] = yield* readAhead(sql`SELECT ahead FROM simulated_clock`);
    const ahead = row?.ahead ?? 0;
    if (!ahead) return yield* work;
    // From the computer's clock, so that work inside other work doesn't move ahead twice.
    const now = () => Date.now() + ahead;
    const nanos = () => BigInt(now()) * 1_000_000n;
    const real = yield* Clock.Clock;
    return yield* work.pipe(
      Effect.provideService(Clock.Clock, {
        currentTimeMillisUnsafe: now,
        currentTimeMillis: Effect.sync(now),
        currentTimeNanosUnsafe: nanos,
        currentTimeNanos: Effect.sync(nanos),
        monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: real.monotonicTimeNanos,
        sleep: (duration) => real.sleep(duration),
      }),
    );
  });

export const moveClockTo = Effect.fnUntraced(function* (time: number) {
  const { sql } = yield* Database;
  yield* sql`UPDATE simulated_clock SET ahead = ${time - Date.now()}`;
});
