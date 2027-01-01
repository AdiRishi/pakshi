import { Call } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { StepTaken } from "../contract/staff/content.ts";

/** What somebody did last to where an entry stands. */
export const LastStep = Schema.Struct({
  did: StepTaken,
  /** Nobody if it was the site's own code or a plan. */
  by: Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.String })),
  at: Schema.Int,
});
const write = Schema.encodeSync(Schema.fromJsonString(LastStep));

/** What to keep of a step of whoever takes it now. */
export const stepOf = Effect.fnUntraced(function* (did: (typeof LastStep.Type)["did"]) {
  const { staff } = yield* Call;
  const at = yield* Clock.currentTimeMillis;
  return write({ did, by: staff && { id: staff.id, name: staff.name }, at });
});
