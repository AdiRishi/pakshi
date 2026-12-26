import type { Bound } from "./bindings.ts";
import * as simulation from "./simulation/index.ts";

declare global {
  /** The bundler drops both imports of simulation code when this is false. */
  const LOCAL_BUILD: boolean;
}

/** The local build also runs without simulation in tests of deployments. */
export const localTools = (bound: Bound) =>
  LOCAL_BUILD && bound.SIMULATED ? simulation : undefined;
