import { OrderRefused, SimulationApi } from "@repo/definition/deployment-api";
import * as Effect from "effect/Effect";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";

import { localDoor, NotRunning } from "../local-site.ts";
import type { Answer } from "../output.ts";

class JobFailed extends Schema.TaggedError<JobFailed, { readonly brand: unique symbol }>(
  "@pakshi/cli/JobFailed",
)("JobFailed", { message: Schema.String }) {}

export const runJob = Effect.fnUntraced(function* ({ name }: { readonly name: string }) {
  const { url, headers } = yield* localDoor;
  const { simulation } = yield* HttpApiClient.make(SimulationApi, {
    baseUrl: url,
    transformClient: HttpClient.mapRequest(HttpClientRequest.setHeaders(headers)),
  });
  const { failed } = yield* simulation
    .runJob({ payload: { name } })
    .pipe(
      Effect.mapError((error) =>
        error instanceof OrderRefused
          ? new JobFailed({ message: error.refused })
          : new NotRunning(),
      ),
    );
  if (failed !== null)
    return yield* new JobFailed({ message: `The job "${name}" failed: ${failed}` });
  return {
    text: `The job "${name}" has run. The terminal of \`npm run dev\` shows the emails that it sent.`,
    data: { name },
  } satisfies Answer;
}, Effect.provide(FetchHttpClient.layer));
