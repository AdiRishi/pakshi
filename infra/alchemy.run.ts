import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export default Alchemy.Stack(
  "Pakshi",
  {
    providers: Cloudflare.providers(),
    state: Layer.unwrap(
      Alchemy.Stage.pipe(
        Effect.map((stage) =>
          stage === "staging" || stage === "prod" ? Cloudflare.state() : Alchemy.localState(),
        ),
      ),
    ),
  },
  Effect.succeed({}),
);
