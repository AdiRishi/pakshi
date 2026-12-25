import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";

/** Any other stage is for trying something, and can be deleted with everything in it. */
export const isProduction = Effect.map(Alchemy.Stage, (stage) => stage === "production");
