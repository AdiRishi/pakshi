import { wireMoney } from "@repo/definition/wire";
import type { Language } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { Cart } from "../contract/index.ts";
import { totalsOf } from "../rules/totals.ts";
import { writingIn } from "../site.ts";
import { explainCode } from "./explain-code.ts";
import { buyable, codeOf, type CartLine, type CartNow } from "./read.ts";
import { cartWords } from "./words.ts";

/** What to tell the buyer about a line that they can't have as it is, or `null`. */
function lineProblem({ offered, quantity, given }: CartLine, { texts }: Language) {
  const say = cartWords[texts];
  if (!offered) return say.gone;
  if (given === quantity) return null;
  return given === 0 ? say.soldOut : say.only(given);
}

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
