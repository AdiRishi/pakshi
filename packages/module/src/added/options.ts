import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Call } from "../calls/call.ts";

/**
 * What the site chose for the module with this ID, as in
 * `const readOptions = optionsOf("acme-reviews", Schema.Struct({ about: Schema.String }))`.
 */
export const optionsOf = <Options>(id: string, options: Schema.Codec<Options, unknown>) => {
  const read = Schema.decodeUnknownEffect(options);
  return Effect.flatMap(Call, ({ release }) => {
    const found = Object.values(release.definition.modules ?? {}).find((one) => one.id === id);
    return Effect.orDie(read(found?.options ?? {}));
  });
};
