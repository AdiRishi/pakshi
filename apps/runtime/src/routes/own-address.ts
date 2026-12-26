import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";

import { studioAddressRoute } from "./addresses.ts";
import { deploymentRoutes, simulationRoutes } from "./deployer.ts";
import { staffRoutes } from "./staff.ts";
import { studioRoutes } from "./studio.ts";

/** The same for everybody, even when the browser sends a staff cookie. */
const publicRoutes = [...studioRoutes, studioAddressRoute];
export const browserRoutes = [...publicRoutes, ...staffRoutes];

export const publicPages = HttpRouter.addAll([
  ...publicRoutes,
  HttpRouter.route("*", "/*", HttpServerResponse.empty({ status: 403 })),
]);

/** A command needs a deployer's key. A staff cookie has no meaning here. */
export const commands = (simulated: boolean) =>
  simulated ? Layer.mergeAll(deploymentRoutes, simulationRoutes) : deploymentRoutes;
