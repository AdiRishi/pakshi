import { Database, Refusal } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Scheduler from "effect/Scheduler";
import { expect, it } from "vitest";

import { openKitchen } from "../kitchen.ts";

const order = (dish: string) =>
  Effect.flatMap(Database, ({ sql }) => sql`INSERT INTO kitchen_orders (dish) VALUES (${dish})`);
const transaction = <A, E>(work: Effect.Effect<A, E, Database>) =>
  Effect.flatMap(Database, (database) => database.transaction(work));
const full = new Refusal({ code: "full", message: "The kitchen is full." });
const dishes = "SELECT dish FROM kitchen_orders ORDER BY rowid";

it("saves what a transaction wrote, or nothing of it after a refusal", async () => {
  const kitchen = await openKitchen();
  await kitchen.run(transaction(Effect.andThen(order("dal"), order("rice"))));
  const refused = kitchen.run(
    transaction(
      Effect.gen(function* () {
        yield* order("soup");
        const { sql } = yield* Database;
        const [row] = yield* sql<{ n: number }>`SELECT count(*) AS n FROM kitchen_orders`;
        if ((row?.n ?? 0) > 2) return yield* full;
      }),
    ),
  );
  await expect(refused).rejects.toThrow("The kitchen is full.");
  expect(await kitchen.rows(dishes)).toEqual([{ dish: "dal" }, { dish: "rice" }]);
});

it("undoes a transaction inside another one alone", async () => {
  const kitchen = await openKitchen();
  await kitchen.run(
    transaction(
      Effect.gen(function* () {
        yield* order("dal");
        yield* transaction(Effect.andThen(order("soup"), full)).pipe(Effect.ignore);
        yield* order("rice");
      }),
    ),
  );
  expect(await kitchen.rows(dishes)).toEqual([{ dish: "dal" }, { dish: "rice" }]);
});

it("stops a transaction that would wait, at once and for good", async () => {
  const kitchen = await openKitchen();
  let waited = false;
  const waiting = kitchen.run(
    transaction(
      Effect.gen(function* () {
        yield* order("dal");
        yield* Effect.promise(() => scheduler.wait(50));
        waited = true;
        yield* order("rice");
      }),
    ),
  );
  await expect(waiting).rejects.toThrow("An asynchronous Effect was executed with Effect.runSync");
  expect(waited).toBe(false);
  expect(await kitchen.rows(dishes)).toEqual([]);
  // What it was waiting for comes, and nothing goes on with it.
  await scheduler.wait(150);
  expect(waited).toBe(false);
  expect(await kitchen.rows(dishes)).toEqual([]);
});

it("goes on without a pause, however long the work is and whichever service does it", async () => {
  const kitchen = await openKitchen();
  // The services of the Runtime bring one along, and nobody empties its queue in a transaction.
  const theirs = Context.make(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync"));
  const cook = Effect.forEach(Array.from({ length: 5000 }), () => Effect.succeed("dal"));
  const work = Effect.all([cook, Effect.provideContext(cook, theirs), order("rice")]);
  await kitchen.run(transaction(work));
  expect(await kitchen.rows(dishes)).toEqual([{ dish: "rice" }]);
});
