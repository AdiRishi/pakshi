import * as Schema from "effect/Schema";

import { Options } from "../index.ts";

export const Text = Schema.NullOr(Schema.String);
/** Milliseconds since 1970. */
export const Time = Schema.Int;
/** `null` for the first page, and then `nextCursor` of the page before. */
export const Cursor = Text;
/** Some things in a sentence, such as "Moor jumper, S × 2". */
export const Named = Schema.Struct({
  title: Schema.String,
  options: Options,
  quantity: Schema.Int,
});
