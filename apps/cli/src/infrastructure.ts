import { writeFile } from "node:fs/promises";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { Stack } from "alchemy";
import * as Alchemist from "alchemy/Alchemist";
import { DestroyError } from "alchemy/Apply";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { reporting } from "./infra/basin.ts";
import { type Failure, type Outcome, Request, stateWorker } from "./infra/contract.ts";
import { network } from "./infra/network.ts";
import { storage } from "./infra/storage.ts";
import { buildEdge, buildEngine } from "./infra/workers.ts";

const request = Schema.decodeSync(Schema.fromJsonString(Request))(process.argv[2] ?? "");

const run = Effect.gen(function* () {
  if (request.stack === "basin") return yield* reporting(request);
  const { account, kind, name } = request;
  const config = {
    state: Cloudflare.state({ accountId: account, workerName: stateWorker(kind, name) }),
    providers: Cloudflare.providers(),
  };
  const options = { profile: "pakshi", stage: "main", operation: "deploy", force: true } as const;

  if (request.stack === "upgrade") {
    // Planning an empty stack updates the state Worker without loading or applying a site's resources.
    const stack = Stack("PakshiMaintenance", config, Effect.void);
    yield* Alchemist.plan({ ...options, stack, updateStateStore: true });
    return { applied: true } as const;
  }

  if (request.stack === "storage") {
    const stack = Stack("PakshiHost", config, storage(name));
    // R2 reconciles omitted lifecycle and CORS settings to empty lists. Keep existing storage intact.
    if (request.existingStorage) {
      const plan = yield* Alchemist.plan({
        ...options,
        stack,
        updateStateStore: request.initialize,
        exclude: ["Builds", "Directory"],
      });
      if (unsafe(plan)) return { error: "unsafe" } as const;
      yield* Alchemist.apply(plan);
      return request.existingStorage;
    }
    const plan = yield* Alchemist.plan({ ...options, stack, updateStateStore: request.initialize });
    if (unsafe(plan)) return { error: "unsafe" } as const;
    return yield* Alchemist.apply(plan);
  }

  const publish =
    request.stack === "network"
      ? network(request)
      : request.stack === "engine"
        ? buildEngine(request.input)
        : buildEdge(request.input);
  const stacks = { network: "PakshiNetwork", engine: "PakshiEngine", edge: "PakshiEdge" };
  const stack = Stack(
    stacks[request.stack],
    config,
    Effect.as(publish, { applied: true } as const),
  );
  const plan = yield* Alchemist.plan({
    ...options,
    stack,
    updateStateStore: false,
    adopt: request.stack !== "network" && request.updating,
  });
  if (unsafe(plan)) return { error: "unsafe" } as const;
  return yield* Alchemist.apply(plan);
});

function unsafe(plan: Alchemist.StackPlan) {
  return plan.resources.some(
    ({ action }) => action === "delete" || action === "replace" || action === "orphaned",
  );
}

function failure(cause: Cause.Cause<Effect.Error<typeof run>>): typeof Failure.Type {
  const error = Cause.squash(cause);
  if (Predicate.isTagged(error, "OwnedBySomeoneElse")) return { error: "occupied" };
  if (
    error instanceof DestroyError &&
    error.failures.some((item) => Predicate.isTagged(Cause.squash(item.cause), "BucketNotEmpty"))
  )
    return { error: "notEmpty" };
  return { error: "failed" };
}

const exit = await Effect.runPromiseExit(
  run.pipe(Effect.scoped, Effect.provide(Alchemist.layer())),
);
const outcome: Outcome = Exit.isSuccess(exit) ? exit.value : failure(exit.cause);
await writeFile("outcome.json", JSON.stringify(outcome));
