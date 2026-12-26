import { inEnglish } from "@repo/definition/texts";
import { transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { unusable } from "../sentences.ts";
import { deliver } from "../settling/arrive.ts";
import { invalid } from "./sale.ts";

/** Gives the buyer at once what costs nothing. */
export const deliverForNothing = Effect.fnUntraced(function* (id: string) {
  const payment = yield* (yield* Books).payments.one(id);
  if (!payment) return;
  yield* deliver(payment, null, null).pipe(
    Effect.catchTag("NotAsAgreed", ({ because }) =>
      Effect.fail(invalid(`It wasn't saved: ${inEnglish(unusable(because))}.`)),
    ),
  );
}, transaction);
