import { simulatedSession } from "@repo/accounts/runtime";
import { SimulationApi } from "@repo/definition/deployment-api";
import { simulatedEmails } from "@repo/email/runtime";
import { declineRenewals, payAsBuyer, refundAsStaff } from "@repo/payments/pretend";
import { checkOutAsBuyer } from "@repo/shop/pretend";
import { signInDeveloper } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import { calling } from "../calling.ts";
import { atSimulatedTime, moveClockTo } from "../simulation/clock.ts";
import { advanceTo, readNextDue, runJobNow, settle, stepTo } from "../simulation/run.ts";
import { orRefuse } from "./only-deployer.ts";

export const simulationCalls = HttpApiBuilder.group(SimulationApi, "simulation", (calls) =>
  calls
    .handle("emails", ({ query }) => orRefuse(simulatedEmails(query.skip)))
    .handle("signIn", ({ payload }) =>
      orRefuse(calling({ actor: "business" }, atSimulatedTime(simulatedSession(payload.account)))),
    )
    .handle("pay", ({ payload: { url, outcome } }) =>
      checkOutAsBuyer(url).pipe(
        Effect.flatMap((paying) => payAsBuyer(paying ?? url, outcome)),
        Effect.map((returnedTo) => ({ returnedTo })),
        (paying) => calling({ actor: "business" }, paying),
        orRefuse,
      ),
    )
    .handle("refund", ({ payload }) =>
      orRefuse(calling({ actor: "business" }, refundAsStaff(payload.payment))),
    )
    .handle("declineRenewals", () => orRefuse(declineRenewals))
    .handle("next", () => orRefuse(readNextDue))
    .handle("settle", () => orRefuse(settle))
    .handle("runJob", ({ payload }) =>
      runJobNow(payload.name).pipe(
        Effect.map((failed) => ({ failed })),
        orRefuse,
      ),
    )
    .handle("start", ({ payload }) => orRefuse(moveClockTo(payload.to)))
    .handle("step", ({ payload }) => orRefuse(stepTo(payload.to)))
    .handle("advance", ({ payload }) => orRefuse(advanceTo(payload.to))),
);

export const developerCalls = HttpApiBuilder.group(SimulationApi, "developer", (calls) =>
  calls.handle("openStudio", () => Effect.orDie(signInDeveloper)),
);
