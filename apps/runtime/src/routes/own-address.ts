import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { studioAddressRoute } from "./addresses.ts";
import { staffRoutes } from "./staff.ts";
import { studioRoutes } from "./studio.ts";

/** The same for everybody, even when the browser sends a staff cookie. */
const publicRoutes = [...studioRoutes, studioAddressRoute];
export const browserRoutes = [...publicRoutes, ...staffRoutes];

export const publicPages = HttpRouter.addAll([
  ...publicRoutes,
  HttpRouter.route("*", "/*", HttpServerResponse.empty({ status: 403 })),
]);
