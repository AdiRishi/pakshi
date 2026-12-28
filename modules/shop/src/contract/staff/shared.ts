import * as Schema from "effect/Schema";

import { Options } from "../index.ts";

/** Milliseconds since 1970. */
export const Time = Schema.Int;
/** Some things in a sentence, such as "Moor jumper, S × 2". */
export const Named = Schema.Struct({
  title: Schema.String,
  options: Options,
  quantity: Schema.Int,
});
