import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type { HttpClientRequest } from "effect/http/HttpClientRequest";
import * as Schedule from "effect/Schedule";

import { NoAnswer } from "../errors.ts";

/** An answer from before the change, or none. `last` says what came instead. */
export class NotYet extends Data.TaggedError("NotYet")<{ readonly last: string }> {}

/** One request to a Worker, without redirects and without a cache on the way. */
export const askWorker = Effect.fnUntraced(function* (
  request: HttpClientRequest,
  timeout: "10 seconds" | "2 minutes" = "10 seconds",
) {
  const client = yield* HttpClient.HttpClient;
  return yield* client.execute(request).pipe(
    Effect.flatMap(({ status, headers, text }) =>
      Effect.map(text, (text) => ({ status, headers, text })),
    ),
    Effect.timeout(timeout),
    Effect.mapError(() => new NotYet({ last: "no answer" })),
  );
});

/**
 * Asks again until the answer comes from what was just deployed. For about ten seconds after a
 * change, Cloudflare's servers answer some requests with the old version and some with the new one.
 * On Pakshi Cloud, all of them sometimes had the old one for 78 seconds after a script's second upload.
 */
export const keepAsking = <A, E, R>(who: string, ask: Effect.Effect<A, E | NotYet, R>) =>
  ask.pipe(
    Effect.retry({
      while: (error) => error instanceof NotYet,
      schedule: Schedule.spaced("250 millis").pipe(Schedule.upTo({ duration: "2 minutes" })),
    }),
    Effect.catchIf(
      (error) => error instanceof NotYet,
      ({ last }) => Effect.fail(new NoAnswer({ who, last })),
    ),
  );
