import { Call, Limits, networkOf, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forVisitors } from "../texts/index.ts";

/** A school can share one address. The network limit also counts browsers that drop their cookie. */
const limitsFor = (who: string, id: string, visitors = 1) => [
  { name: ["email", who, id, "short"], most: 20 * visitors, minutes: 10 },
  { name: ["email", who, id, "day"], most: 100 * visitors, minutes: 24 * 60 },
];

/** A site sends as the business, even when a visitor asked it to. */
export const countVisitorEmail = Effect.gen(function* () {
  const { browser, rememberGuest } = yield* Call;
  if (!browser) return;
  const { session, guest, address } = browser;
  if (!session) rememberGuest();
  const allowed = yield* (yield* Limits).take([
    ...(session ? limitsFor("session", session) : limitsFor("guest", guest ?? "")),
    ...limitsFor("network", networkOf(address), 20),
  ]);
  if (!allowed)
    return yield* new Refusal({
      code: "too_many",
      message: "You have requested too many emails. Try again later.",
      says: forVisitors.said("tooMany"),
    });
});
