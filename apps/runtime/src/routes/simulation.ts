import { simulatedSession } from "@repo/accounts/runtime";
import { simulatedEmails } from "@repo/email/runtime";
import { decodeInput } from "@repo/runtime/host";
import { signInDeveloper } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { advanceTo, readNextDue, settle } from "../simulation/run.ts";
import { onlyDeployer } from "./only-deployer.ts";

const decodeTime = decodeInput(Schema.Struct({ to: Schema.Int }));
const decodeAccount = decodeInput(Schema.Struct({ account: Schema.String }));
const Skip = Schema.Struct({ skip: Schema.FiniteFromString });
const done = Effect.succeed(HttpServerResponse.empty());

/** For `pakshi/testing` and local development. A deployed site doesn't have them. */
export const simulationRoutes = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/simulation/emails",
    onlyDeployer(
      Effect.gen(function* () {
        const { skip } = yield* HttpServerRequest.schemaSearchParams(Skip);
        return HttpServerResponse.jsonUnsafe(yield* simulatedEmails(skip));
      }),
    ),
  ),
  HttpRouter.add("GET", "/simulation/studio", signInDeveloper),
  HttpRouter.add(
    "POST",
    "/simulation/sign-in",
    onlyDeployer(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const { account } = yield* decodeAccount(yield* request.json);
        return HttpServerResponse.text(yield* simulatedSession(account));
      }),
    ),
  ),
  HttpRouter.add(
    "GET",
    "/simulation/next",
    onlyDeployer(Effect.map(readNextDue, (next) => HttpServerResponse.jsonUnsafe(next))),
  ),
  HttpRouter.add("POST", "/simulation/settle", onlyDeployer(Effect.andThen(settle, done))),
  HttpRouter.add(
    "POST",
    "/simulation/advance",
    onlyDeployer(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const { to } = yield* decodeTime(yield* request.json);
        yield* advanceTo(to);
        return yield* done;
      }),
    ),
  ),
);
