import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { PreventSchedulerYield } from "effect/Scheduler";

import type { Now } from "./protocol.ts";

const valueOf = <A>(exit: Exit.Exit<A>) => {
  if (Exit.isSuccess(exit)) return exit.value;
  throw Cause.squash(exit.cause);
};

/**
 * Runs some work, and gives its value at once if nothing in it had to wait. Inside a transaction it
 * stops whatever does, and gives `waited`: later, that would save what was undone.
 */
export const runNow =
  <R>(services: Context.Context<R>) =>
  <A, Waited>(
    work: Effect.Effect<A, never, R>,
    { isInside, waited }: { readonly isInside: boolean; readonly waited: () => Waited },
  ): Now<A | Waited> => {
    // The exit of the work is a value here, so only work that waits makes this one fail.
    // Outside, it says nothing: a module can keep what is here, and use it in a transaction later.
    const here = isInside ? Context.add(services, PreventSchedulerYield, true) : services;
    const exit = Effect.runSyncExitWith(here)(Effect.exit(work));
    if (Exit.isSuccess(exit)) return valueOf(exit.value);
    const [reason] = exit.cause.reasons;
    if (!reason || !Cause.isDieReason(reason) || !Cause.isAsyncFiberError(reason.defect))
      throw Cause.squash(exit.cause);
    const { fiber } = reason.defect;
    if (isInside) {
      fiber.interruptUnsafe();
      return waited();
    }
    // SAFETY: It is the fiber of the work above, which gives its exit.
    const running = fiber as Fiber.Fiber<Exit.Exit<A>>;
    return Effect.runPromise(Fiber.join(running)).then(valueOf);
  };

/** The value of the other side, whichever way it comes. */
export const fromNow = <A>(get: () => Now<A>) =>
  Effect.suspend(() => {
    const value = get();
    return value instanceof Promise ? Effect.promise(() => value) : Effect.succeed(value);
  });
