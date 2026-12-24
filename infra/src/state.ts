import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export const stackName = "Pakshi";

/** Whether this is a real installation, and not a developer's own. */
export const isShared = Effect.map(
  Alchemy.Stage,
  (stage) => stage === "staging" || stage === "prod",
);

/** Every operator of a real installation needs its record, so it's in the Cloudflare account. */
export const state = Layer.unwrap(
  Effect.map(isShared, (shared) => (shared ? Cloudflare.state() : Alchemy.localState())),
);
