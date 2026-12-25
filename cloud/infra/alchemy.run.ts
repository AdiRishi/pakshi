import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { cloud } from "./src/cloud.ts";
import { isProduction } from "./src/stage.ts";

/** Every operator needs the record of the real installation, so that one is in Cloudflare. */
const state = Layer.unwrap(
  Effect.map(isProduction, (shared) => (shared ? Cloudflare.state() : Alchemy.localState())),
);

export default Alchemy.Stack("pakshi-cloud", { providers: Cloudflare.providers(), state }, cloud);
