import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as Layer from "effect/Layer";

/** Runs what the `pakshi` command does, with requests that can reach the trial's domains. */
export const onComputer = <A, E>(
  work: Effect.Effect<
    A,
    E,
    Layer.Success<typeof NodeServices.layer | typeof FetchHttpClient.layer>
  >,
  passOn: typeof fetch,
) =>
  Effect.runPromise(
    work.pipe(
      Effect.provide([NodeServices.layer, FetchHttpClient.layer]),
      Effect.provideService(FetchHttpClient.Fetch, passOn),
    ),
  );
