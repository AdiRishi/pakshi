import { CurrentAccount } from "@repo/accounts";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { asksForThemselves } from "./scope.ts";

/** The first currency that the site collects, for whoever asks for none. */
export const firstCurrency = Effect.map(Call, ({ release }) => {
  const [first = ""] = Object.keys(release.definition.payments?.currencies ?? {});
  return first;
});

/**
 * The currencies in which to show a price, the best one first: that of the visitor who is signed in,
 * and then the one that the site asks for. An event has none of a visitor, because a handler reads it.
 */
export const currenciesFor = Effect.fnUntraced(function* (asked: string | undefined) {
  const { currencyFrom } = (yield* Call).release.definition.payments ?? {};
  const theirs =
    currencyFrom !== undefined && (yield* asksForThemselves)
      ? yield* (yield* CurrentAccount).chosenIn(currencyFrom)
      : null;
  return [...(theirs === null ? [] : [theirs]), asked ?? (yield* firstCurrency)];
});
