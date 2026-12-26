import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { moneyText } from "../money-text.ts";
import type { Amount } from "../provider/index.ts";
import { Providers } from "../providers.ts";
import { forStaff } from "../texts/staff/index.ts";

/** Nobody could pay less than a provider charges, so the site hears of it at once. */
export const checkLeast = Effect.fnUntraced(function* (name: string, amount: Amount) {
  if (amount.minorUnits === 0) return;
  // Its keys are there, so nobody can expect this to fail.
  const provider = yield* Effect.orDie((yield* Providers).get(name));
  const least = provider.least(amount.currency);
  if (amount.minorUnits < least)
    return yield* new Refusal({
      code: "invalid",
      message: `${provider.name} charges no less than ${moneyText({ ...amount, minorUnits: least }, "en")}.`,
      says: forStaff.said("ask.least", { amount: { ...amount, minorUnits: least } }),
    });
});
