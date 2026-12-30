import { maxAvailabilityPlaces } from "@repo/definition/wire";
import type { JsonObject } from "@repo/module/site";

import { RefusalError } from "../refusal.ts";
import type { Scope } from "../scope.ts";
import type { CallResult } from "./calls.ts";
import { type Context, currentContext, forThisRequest, isInCheck, isInQuery } from "./context.ts";

interface AvailabilityBatch {
  readonly places: JsonObject[];
  readonly answers: Promise<CallResult<"data.left_many">>;
  readonly send: () => void;
}

const pending = new WeakMap<Context, Map<string, AvailabilityBatch>>();

export function sendAvailability(context: Context) {
  const batches = pending.get(context);
  if (batches) for (const batch of batches.values()) batch.send();
}

export async function placesLeft(
  scope: Scope,
  collection: string,
  place: JsonObject,
  rule?: string,
) {
  const context = currentContext();
  const batches = pending.getOrInsertComputed(context, () => new Map<string, AvailabilityBatch>());
  const key = JSON.stringify([
    scope.actor,
    scope.extension,
    collection,
    rule,
    isInQuery(),
    isInCheck(),
  ]);
  let batch = batches.get(key);
  if (!batch) {
    const places: JsonObject[] = [];
    const { promise, resolve } = Promise.withResolvers<CallResult<"data.left_many">>();
    const send = forThisRequest(() => {
      if (batches.get(key) !== batch) return;
      batches.delete(key);
      resolve(
        scope.ask("data.left_many", { collection, places, ...(rule !== undefined && { rule }) }),
      );
    });
    batch = { places, answers: promise, send };
    batches.set(key, batch);
    queueMicrotask(send);
  }
  const index = batch.places.push(place) - 1;
  if (batch.places.length === maxAvailabilityPlaces) batch.send();
  const answer = (await batch.answers)[index]!;
  if (typeof answer === "number") return answer;
  throw new RefusalError(answer);
}
