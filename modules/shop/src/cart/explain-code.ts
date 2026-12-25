import { moneyText } from "@repo/definition/values";
import { Call } from "@repo/module/runtime";
import type { Language } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { CodeProblem } from "../rules/codes.ts";
import { cartWords } from "./words.ts";

/** What to tell the buyer about the code that they typed. */
export const explainCode = Effect.fnUntraced(function* (
  problem: CodeProblem,
  currency: string,
  { tag, texts }: Language,
) {
  const say = cartWords[texts];
  const { timeZone } = (yield* Call).release.definition;
  switch (problem.is) {
    case "unknown":
      return say.unknown;
    case "not_yet":
      return say.notYet(
        new Intl.DateTimeFormat(tag, { dateStyle: "long", timeZone }).format(problem.from),
      );
    case "over":
      return say.over;
    case "used_up":
      return say.usedUp;
    case "too_little":
      return say.tooLittle(moneyText(problem.least, currency, tag));
  }
});
