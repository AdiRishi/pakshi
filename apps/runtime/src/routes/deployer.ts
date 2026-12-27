import { DeploymentApi, SimulationApi } from "@repo/definition/deployment-api";
import { simulatedEmails } from "@repo/email/runtime";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";

import { backupCalls } from "./backup.ts";
import { databaseCalls } from "./database.ts";
import { deploymentCalls } from "./deploy.ts";
import { importCalls } from "./importing.ts";
import { onlyDeployer, orRefuse } from "./only-deployer.ts";

/** What a command and Pakshi Cloud ask. Only the Runtime's own address has it. */
export const deploymentRoutes = HttpApiBuilder.layer(DeploymentApi).pipe(
  Layer.provide([deploymentCalls, backupCalls, databaseCalls, importCalls]),
  Layer.provide([onlyDeployer, HttpServer.layerServices]),
);

export const readInbox = HttpApiBuilder.handler(
  SimulationApi,
  "simulation",
  "emails",
  ({ query }) => orRefuse(simulatedEmails(query.skip)),
);
const inbox = HttpApi.make("preview").add(
  HttpApiGroup.make("inbox").add(SimulationApi.groups.simulation.endpoints.emails),
);
export const inboxRoutes = HttpApiBuilder.layer(inbox).pipe(
  Layer.provide(HttpApiBuilder.group(inbox, "inbox", (calls) => calls.handle("emails", readInbox))),
  Layer.provide([onlyDeployer, HttpServer.layerServices]),
);
