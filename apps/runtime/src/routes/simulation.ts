import { simulatedSession } from "@repo/accounts/runtime";
import { simulatedEmails } from "@repo/email/runtime";
import { declineRenewals, payAsBuyer, refundAsStaff } from "@repo/payments/pretend";
import type { Refusal } from "@repo/runtime";
import { decodeInput } from "@repo/runtime/host";
import { checkOutAsBuyer } from "@repo/shop/pretend";
import { signInDeveloper } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { calling } from "../calling.ts";
import { atSimulatedTime, moveClockTo } from "../simulation/clock.ts";
import { advanceTo, readNextDue, settle, stepTo } from "../simulation/run.ts";
import { onlyDeployer } from "./only-deployer.ts";

const decodeTime = decodeInput(Schema.Struct({ to: Schema.Int }));
const decodeAccount = decodeInput(Schema.Struct({ account: Schema.String }));
const decodePaying = decodeInput(
  Schema.Struct({
    url: Schema.String,
    outcome: Schema.Literals(["paid", "declined", "cancelled"]),
  }),
);
const decodeRefund = decodeInput(Schema.Struct({ payment: Schema.String }));
const refused = ({ message, fix }: Refusal) =>
  Effect.succeed(
    HttpServerResponse.jsonUnsafe(
      { refused: fix === undefined ? message : `${message} ${fix}` },
      { status: 422 },
    ),
  );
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
        return HttpServerResponse.text(yield* atSimulatedTime(simulatedSession(account)));
      }),
    ),
  ),
  HttpRouter.add(
    "POST",
    "/simulation/pay",
    onlyDeployer(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const { url, outcome } = yield* decodePaying(yield* request.json);
        const returnedTo = yield* calling(
          {},
          Effect.flatMap(checkOutAsBuyer(url), (paying) => payAsBuyer(paying ?? url, outcome)),
        );
        return HttpServerResponse.jsonUnsafe({ returnedTo });
      }).pipe(Effect.catchTag("Refusal", refused)),
    ),
  ),
  HttpRouter.add(
    "POST",
    "/simulation/refund",
    onlyDeployer(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const { payment } = yield* decodeRefund(yield* request.json);
        yield* calling({}, refundAsStaff(payment));
        return yield* done;
      }).pipe(Effect.catchTag("Refusal", refused)),
    ),
  ),
  HttpRouter.add(
    "POST",
    "/simulation/decline-renewals",
    onlyDeployer(Effect.andThen(declineRenewals, done)),
  ),
  HttpRouter.add(
    "GET",
    "/simulation/next",
    onlyDeployer(Effect.map(readNextDue, (next) => HttpServerResponse.jsonUnsafe(next))),
  ),
  HttpRouter.add("POST", "/simulation/settle", onlyDeployer(Effect.andThen(settle, done))),
  HttpRouter.add(
    "POST",
    "/simulation/start",
    onlyDeployer(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const { to } = yield* decodeTime(yield* request.json);
        yield* moveClockTo(to);
        return yield* done;
      }),
    ),
  ),
  HttpRouter.add(
    "POST",
    "/simulation/step",
    onlyDeployer(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const { to } = yield* decodeTime(yield* request.json);
        return HttpServerResponse.jsonUnsafe(yield* stepTo(to));
      }),
    ),
  ),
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
