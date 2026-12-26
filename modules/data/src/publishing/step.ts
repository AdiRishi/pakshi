import { Call } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** What somebody did last to where an entry stands. "due" is a plan whose time came,
 * and "over" the end that somebody has chosen. */
export const LastStep = Schema.Struct({
  did: Schema.Literals([
    "publish",
    "due",
    "unpublish",
    "over",
    "schedule",
    "unschedule",
    "replace_picture",
    "replace_file",
    "change_picture",
    "change_file",
  ]),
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
