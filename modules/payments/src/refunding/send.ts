import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { Providers } from "../providers.ts";
import { byHand, fail, later, record, sumOf } from "./outcome.ts";
import { compareTakenBack } from "./taken-back.ts";

/** Asks the provider to give one part of the money back, or looks how that went. */
export const sendRefund = (id: string) =>
  again(
    Effect.gen(function* () {
      const { save, refunds, attempts } = yield* Books;
      const row = yield* refunds.one(id);
      if (!row || row.lookAt === null) return;
      const attempt = yield* attempts.one(row.attemptId);
      if (!attempt)
        return yield* Effect.die(new Error(`Nobody paid what refund ${id} gives back.`));
      // The site has changed to another one, and the code of this one went with it.
      const { about, get } = yield* Providers;
      if (!(yield* about(attempt.provider))) return yield* byHand(row, attempt.provider);
      const provider = yield* get(attempt.provider).pipe(Effect.result);
      if (provider._tag === "Failure") return yield* later(row, provider.failure.message);
      if (provider.success.account !== attempt.account)
        return yield* byHand(row, provider.success.name, attempt.account);
      if (!provider.success.refunds || attempt.reference === null)
        return yield* byHand(row, provider.success.name);
      if (row.state === "asked" || row.state === "failed") {
        // Somebody can have given it back in the provider's dashboard since the last try.
        const gone = yield* compareTakenBack(attempt).pipe(
          Effect.as(null),
          Effect.catchTag("ProviderUnclear", (error) => Effect.succeed(error)),
        );
        if (gone) return yield* later(row, gone.message);
      }
      const due = yield* refunds.one(id);
      if (!due || due.lookAt === null) return;
      const asked = { id: due.name, payment: attempt.reference, amount: sumOf(due) };
      // What went back already is only looked at, so that it can't go back a second time.
      const standing = yield* (
        due.state === "done" ? provider.success.lookRefund(asked) : provider.success.refund(asked)
      ).pipe(Effect.result);
      if (standing._tag === "Success")
        return yield* standing.success
          ? record(due, standing.success, provider.success.name)
          : save(refunds.change(due, { lookAt: null }));
      return yield* standing.failure._tag === "ProviderUnclear"
        ? later(due, standing.failure.message)
        : fail(due, { because: "refused", said: standing.failure.message });
    }),
  );
