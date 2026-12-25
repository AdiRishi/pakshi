import { Call, type Visitor } from "@repo/runtime";
import * as Effect from "effect/Effect";

/** The language of a payment until its buyer opens the page, which knows better. */
export const chooseLanguage = Effect.fnUntraced(function* (_visitor: Visitor | null) {
  const { languages } = (yield* Call).release.definition;
  return languages[0];
});
