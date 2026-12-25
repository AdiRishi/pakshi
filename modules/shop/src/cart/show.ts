import { moneyText, wireMoney } from "@repo/definition";
import type { Language } from "@repo/pages";
import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";

import type { Cart } from "../contract/index.ts";
import type { CodeProblem } from "../rules/codes.ts";
import { totalsOf } from "../rules/totals.ts";
import { writingIn } from "../site.ts";
import { buyable, codeOf, type CartLine, type CartNow } from "./read.ts";
import { cartWords } from "./words.ts";

/** What to tell the buyer about a line that they can't have as it is, or `null`. */
function lineProblem({ offered, quantity, given }: CartLine, { texts }: Language) {
  const say = cartWords[texts];
  if (!offered) return say.gone;
  if (given === quantity) return null;
  return given === 0 ? say.soldOut : say.only(given);
}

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

/**
 * The cart as the site gets it. Its lines are what the buyer asked for, also if there is less of it.
 * The code and the total count only what can be bought, as the checkout does.
 */
export const showCart = Effect.fnUntraced(function* (cart: CartNow, language: string) {
  const { currency, lines } = cart;
  const writing = yield* writingIn(language);
  const things = buyable(cart);
  const { name, takes, problem } = yield* codeOf(cart, things);
  const { subtotal, discount } = totalsOf(things, takes, null);
  return {
    lines: lines.map((line) => ({
      id: line.id,
      variantId: line.variant,
      title: line.title,
      options: line.options,
      image: line.offered?.image ?? null,
      quantity: line.quantity,
      total: wireMoney((line.offered?.price ?? 0) * line.quantity, currency),
      problem: lineProblem(line, writing),
      note: line.note || null,
    })),
    count: lines.reduce((sum, { quantity }) => sum + quantity, 0),
    discount: takes && { code: name, amount: wireMoney(discount, currency) },
    codeProblem: problem && lines.length ? yield* explainCode(problem, currency, writing) : null,
    total: wireMoney(subtotal - discount, currency),
  } satisfies Cart;
});
