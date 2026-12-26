import { productsCollection } from "@repo/definition";
import { Call, Events, tell, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { goods } from "../contract/goods.ts";
import { readPublished } from "../reading/published.ts";
import { carryOut, type Part } from "../writing/parts.ts";

const productsIn = Effect.fnUntraced(function* (ids: readonly string[], language: string) {
  const collection = productsCollection;
  const rows = Object.values(yield* readPublished({ collection, ids, language, whole: true }));
  const answers = rows.length
    ? yield* tell(goods, "describes", { collection, rows, language })
    : [];
  const shown = answers.find((one) => one !== null) ?? [];
  return new Map(shown.map((product) => [product.id, product]));
});

/**
 * Publishing one language can change the others too, including their prices and links to translations.
 * Compare the public products on both sides of the write, while the same transaction holds the stock.
 */
export const savePublication = Effect.fnUntraced(function* (
  collection: string,
  ids: readonly string[],
  parts: readonly Part[],
) {
  if (collection !== productsCollection || !ids.length) return yield* carryOut(parts);
  const { languages, handlers, webhooks = {} } = (yield* Call).release.definition;
  const listened = [
    ...handlers.events.map(({ event }) => event),
    ...Object.values(webhooks).flatMap(({ events }) => events),
  ];
  const heard = listened.includes("product.published") || listened.includes("product.unpublished");
  if (!heard) return yield* carryOut(parts);
  const { save } = yield* Events;
  const before = new Map<string, Effect.Success<ReturnType<typeof productsIn>>>();
  for (const language of languages) before.set(language, yield* productsIn(ids, language));
  yield* carryOut(parts);
  for (const [language, previous] of before) {
    const current = yield* productsIn(ids, language);
    for (const id of ids) {
      const was = previous.get(id);
      const product = current.get(id);
      if (product && !Equal.equals(was, product))
        yield* carryOut(yield* save("product.published", { language, product }));
      else if (!product && was)
        yield* carryOut(yield* save("product.unpublished", { language, product: was }));
    }
  }
}, transaction);
