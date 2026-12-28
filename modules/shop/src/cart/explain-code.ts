import type { Reader } from "@repo/definition/texts";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { CodeProblem } from "../rules/codes.ts";
import { forVisitors } from "../texts/index.ts";

/** What to tell the buyer about the code that they typed. */
export const explainCode = Effect.fnUntraced(function* (
  problem: CodeProblem,
  currency: string,
  language: Reader,
) {
  const say = forVisitors.in(language);
  const { timeZone } = (yield* Call).release.definition;
  switch (problem.is) {
    case "ineligible":
      return say("code.ineligible");
    case "unknown":
      return say("code.unknown");
    case "not_yet":
      return say("code.notYet", { day: { day: problem.from, timeZone } });
    case "over":
      return say("code.over");
    case "used_up":
      return say("code.usedUp");
    case "too_little":
      return say("code.tooLittle", { amount: { minorUnits: problem.least, currency } });
  }
});
