import { wireMoney } from "@repo/definition/wire";
import { readerFor } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Cart } from "../contract/index.ts";
import { totalsOf } from "../rules/totals.ts";
import { forVisitors, type SayToBuyers } from "../texts/index.ts";
import { explainCode } from "./explain-code.ts";
import { buyable, codeOf, type CartLine, type CartNow } from "./read.ts";

function lineProblems({ offered, quantity, given, title, options }: CartLine, say: SayToBuyers) {
  if (given === quantity) return [];
  const detail = Object.values(options).join(", ");
  const thing = detail ? `${title} (${detail})` : title;
  if (!offered) return [say("cart.gone", { thing })];
  return [given === 0 ? say("cart.soldOut", { thing }) : say("cart.only", { thing, count: given })];
}

/**
 * The cart as the site gets it. Its lines are what the buyer asked for, also if there is less of it.
 * The code and the total count only what can be bought, as the checkout does.
 */
export const showCart = Effect.fnUntraced(function* (cart: CartNow, language: string) {
  const { currency, lines } = cart;
  const reader = yield* readerFor(language);
  const things = buyable(cart);
  const { name, takes, problem } = yield* codeOf(cart, things);
  const { subtotal, discount } = totalsOf(things, takes);
  const say = forVisitors.in(reader);
  const problems = lines.flatMap((line) => lineProblems(line, say));
  if (problem && lines.length) problems.push(yield* explainCode(problem, currency, reader));
  return {
    market: cart.market.id,
    problems,
    lines: lines.map((line) => ({
      id: line.id,
      variantId: line.variant,
      comesOn: line.comesOn,
      title: line.title,
      options: line.options,
      image: line.offered?.image ?? null,
      quantity: line.quantity,
      total: wireMoney((line.offered?.price ?? 0) * line.quantity, currency),
      note: line.note || null,
    })),
    count: lines.reduce((sum, { quantity }) => sum + quantity, 0),
    discount: takes && { code: name, amount: wireMoney(discount, currency) },
    total: wireMoney(subtotal - discount, currency),
  } satisfies Cart;
});
