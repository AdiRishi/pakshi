import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { nameOfOnce } from "../books/names.ts";
import { compareAfterRestore } from "../notices/compare.ts";
import { Providers, providerTitle } from "../providers.ts";
import type { ReadFacts } from "./facts.ts";
import { compareTakenBack } from "./taken-back.ts";

/** The payments that brought the money of these, with credit from older ones. */
const sourcesOf = Effect.fnUntraced(function* ({ payments: all }: ReadFacts) {
  const { sql, payments } = yield* Books;
  const ids = all.flatMap(({ id, holdings }) => [id, ...holdings.map(({ source }) => source)]);
  return yield* payments.find(sql`id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`);
});

/**
 * Brings the books up to date before a refund is worked out from them. A notice can be late, and a
 * database that was put back doesn't know what went back since.
 */
export const askFirst = Effect.fnUntraced(function* (facts: ReadFacts) {
  const { sql, attempts } = yield* Books;
  const paidBy = (yield* sourcesOf(facts)).flatMap((source) => source.paidBy ?? []);
  const paid = yield* attempts.find(
    sql`id IN (SELECT value FROM json_each(${JSON.stringify(paidBy)}))`,
  );
  const { get } = yield* Providers;
  for (const name of new Set(paid.map(({ provider }) => provider))) {
    // Without its keys nothing goes back now, and the job asks again.
    if ((yield* Effect.option(get(name)))._tag === "None") continue;
    yield* compareAfterRestore(name).pipe(
      Effect.catchTag("ProviderUnclear", ({ message }) =>
        Effect.flatMap(providerTitle(name), (title) =>
          Effect.fail(
            new Refusal({
              code: "condition",
              message: `A backup was put back, and Pakshi doesn't know yet what ${title} gave back since. ${message}`,
              fix: "Try again in a few minutes.",
              words: {
                en: `A backup was put back, and Pakshi is still asking ${title} what went back since. Try again in a few minutes.`,
                fr: `Une sauvegarde a été remise en place, et Pakshi demande encore à ${title} ce qui a été remboursé depuis. Réessayez dans quelques minutes.`,
              },
            }),
          ),
        ),
      ),
    );
  }
  for (const attempt of paid)
    yield* compareTakenBack(attempt).pipe(
      // The refund waits for the same provider, and asks once more before it goes out.
      Effect.catchTag("ProviderUnclear", (error) =>
        Effect.logWarning("Pakshi doesn't know what went back before a refund", error),
      ),
    );
});

/** Whether money went back under this name already, and a database that was put back forgot it. */
export const wentBackBefore = Effect.fnUntraced(function* (
  facts: ReadFacts,
  target: string,
  once: string,
) {
  const { sql, refunds } = yield* Books;
  const paidBy = (yield* sourcesOf(facts)).flatMap((source) => source.paidBy ?? []);
  const ids = yield* Effect.forEach(
    facts.payments.flatMap(({ id }) => paidBy.map((attempt) => [attempt, id] as const)),
    ([attempt, payment]) => nameOfOnce(attempt, payment, target, once),
  );
  const found = yield* refunds.find(
    sql`id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
  );
  return found.length > 0;
});
