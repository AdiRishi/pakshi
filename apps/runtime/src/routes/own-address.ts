import * as Layer from "effect/Layer";

import { studioAddressRoute } from "./addresses.ts";
import { deploymentRoutes, simulationRoutes } from "./deployer.ts";
import { onlyStudio, staffRoutes } from "./staff.ts";
import { studioRoutes } from "./studio.ts";

/**
 * What the Runtime's own address has for whoever comes from anywhere. Each of these needs the key of a
 * deployer or is the same for everybody, so the cookies of a member of staff open nothing here.
 */
const open = Layer.mergeAll(deploymentRoutes, studioRoutes, studioAddressRoute);
const openWhenSimulated = Layer.mergeAll(open, simulationRoutes);

/** For a page of any other address, and for whoever has no page. */
export const anybodysRoutes = (isSimulated: boolean) =>
  Layer.mergeAll(isSimulated ? openWhenSimulated : open, onlyStudio);

/** For a page of Studio. */
export const studiosRoutes = (isSimulated: boolean) =>
  Layer.mergeAll(isSimulated ? openWhenSimulated : open, staffRoutes);
