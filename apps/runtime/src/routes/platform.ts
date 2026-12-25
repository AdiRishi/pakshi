import type { JobOutcome } from "@repo/definition/wire";
import { retryDelay } from "@repo/kernel";
import { decodeInput } from "@repo/module/contract";
import { JobMessage } from "@repo/module/host";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { runClock, runJob } from "../background.ts";

const decodeDelivery = decodeInput(
  Schema.Struct({ job: JobMessage, attempts: Schema.Int, dead: Schema.Boolean }),
);

/** What Cloudflare does by itself for a site in its owner's account: `queue` and `scheduled`. */
export const platformRoutes = Layer.mergeAll(
  HttpRouter.add(
    "POST",
    "/job",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { job, attempts, dead } = yield* decodeDelivery(yield* request.json);
      const finished = yield* runJob(job, attempts, dead);
      return HttpServerResponse.jsonUnsafe({
        again: finished ? null : retryDelay(attempts),
      } satisfies JobOutcome);
    }),
  ),
  HttpRouter.add("POST", "/clock", Effect.as(runClock, HttpServerResponse.empty())),
);
