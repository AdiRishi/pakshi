import * as Effect from "effect/Effect";

import type { Call } from "./call.ts";
import { type Failure, onlyRefusals } from "./failure.ts";

/** Makes the handlers of a module's calls, with the services that they need. */
export const inModule = <Services>() =>
  Effect.map(
    Effect.context<Services>(),
    (services) =>
      <Input, Output>(run: (input: Input) => Effect.Effect<Output, Failure, Services | Call>) =>
      (input: Input) =>
        onlyRefusals(run(input)).pipe(Effect.provideContext(services)),
  );
