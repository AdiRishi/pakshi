import { DeploymentApi, SimulationApi } from "@repo/definition/deployment-api";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";

import { backupCalls } from "./backup.ts";
import { databaseCalls } from "./database.ts";
import { deploymentCalls } from "./deploy.ts";
import { importCalls } from "./importing.ts";
import { onlyDeployer } from "./only-deployer.ts";
import { developerCalls, simulationCalls } from "./simulation.ts";

/** What a command and Pakshi Cloud ask. Only the Runtime's own address has it. */
export const deploymentRoutes = HttpApiBuilder.layer(DeploymentApi).pipe(
  Layer.provide([deploymentCalls, backupCalls, databaseCalls, importCalls]),
  Layer.provide([onlyDeployer, HttpServer.layerServices]),
);

/** For `pakshi/testing` and local development. A deployed site doesn't have them. */
export const simulationRoutes = HttpApiBuilder.layer(SimulationApi).pipe(
  Layer.provide([simulationCalls, developerCalls]),
  Layer.provide([onlyDeployer, HttpServer.layerServices]),
);
