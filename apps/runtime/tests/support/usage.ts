import { siteObjectName } from "@repo/definition/hosting";
import { Database } from "@repo/module/runtime";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { expect } from "vitest";

export const site = () => env.OBJECT.getByName(siteObjectName);
export const installation = () => env.OBJECT.getByName("installation");
export const restart = (object: ReturnType<typeof site>) =>
  expect(runInDurableObject(object, (_, state) => state.abort("Restart"))).rejects.toThrow(
    "Restart",
  );
export const run = <A, E>(work: Effect.Effect<A, E, Database>, object = site()) =>
  runInDurableObject(object, (_, { storage }) =>
    Effect.runPromise(Effect.provide(work, Database.layer(storage))),
  );
export const host = <A, E>(work: Effect.Effect<A, E, Database>) => run(work, installation());
