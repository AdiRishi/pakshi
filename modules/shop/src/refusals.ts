import { refusalOf } from "@repo/data";
import { Refusal, RuleBroken } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Somebody else has what this buyer wants to buy. */
export const soldOut = new Refusal({
  code: "full",
  message: "There isn't enough of something in the order any more.",
  words: {
    en: "There isn't enough of something in the order any more.",
    fr: "Il n'y a plus assez d'un article de la commande.",
  },
});

/** The rule that stops a batch when something changed after it was read. */
export const changed = "shop.changed";

/** Works something out and saves it again if somebody was faster. */
export const again = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.retry(work, {
    times: 8,
    while: (error) =>
      Schema.is(RuleBroken)(error) &&
      (error.rule === changed || error.kind === "unique" || refusalOf(error)?.code === "full"),
  });
