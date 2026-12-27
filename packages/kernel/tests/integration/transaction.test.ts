import { Database, transaction } from "@repo/module/runtime";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scheduler from "effect/Scheduler";
import { assert, expect, it } from "vitest";

import { openRegister, full } from "../register.ts";
import { inObject } from "../site-object.ts";

const withRegister =
  <E>(
    test: (register: Effect.Success<typeof openRegister>) => Effect.gen.Return<void, E, Database>,
  ) =>
  () =>
    inObject((storage) =>
      Effect.runPromise(
        Effect.flatMap(openRegister, Effect.fnUntraced(test)).pipe(
          Effect.provide(Database.layer(storage)),
        ),
      ),
    );

it(
  "preserves earlier bookings when a group cannot fit",
  withRegister(function* ({ book, students }) {
    yield* transaction(book("Mira"));
    const rejected = yield* Effect.flip(
      transaction(
        Effect.gen(function* () {
          yield* book("Ben");
          yield* book("Cam");
          return yield* full;
        }),
      ),
    );
    expect(rejected).toMatchObject({ code: "full" });
    expect(yield* students).toEqual(["Mira"]);
  }),
);

it(
  "rolls back only the refused part of a nested transaction",
  withRegister(function* ({ book, students }) {
    yield* transaction(
      Effect.gen(function* () {
        yield* book("Ana");
        yield* transaction(Effect.andThen(book("Ben"), full)).pipe(
          Effect.catchTag("Refusal", () => Effect.void),
        );
        yield* book("Cam");
      }),
    );
    expect(yield* students).toEqual(["Ana", "Cam"]);
  }),
);

it(
  "rolls back a transaction that waits and prevents later writes when the reply arrives",
  withRegister(function* ({ book, students }) {
    const reply = Promise.withResolvers<void>();
    const result = yield* Effect.exit(
      transaction(
        Effect.gen(function* () {
          yield* book("Ana");
          yield* Effect.promise(() => reply.promise);
          yield* book("Ben");
        }),
      ),
    );
    assert(Exit.isFailure(result));
    const failure = Cause.squash(result.cause);
    assert(Cause.isAsyncFiberError(failure));
    expect(yield* students).toEqual([]);
    reply.resolve();
    yield* Fiber.await(failure.fiber);
    expect(yield* students).toEqual([]);
  }),
);

it(
  "commits long synchronous work even when a service supplies its own scheduler",
  withRegister(function* ({ book, students }) {
    const theirs = Context.make(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync"));
    const work = Effect.forEach(Array.from({ length: 5000 }), () => Effect.void, { discard: true });
    yield* transaction(Effect.all([work, Effect.provideContext(work, theirs), book("Ana")]));
    expect(yield* students).toEqual(["Ana"]);
  }),
);
