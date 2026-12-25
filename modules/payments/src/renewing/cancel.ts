import { Access } from "@repo/access";
import * as Effect from "effect/Effect";

import { actAt } from "../act.ts";
import { again, Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { reasonFor, saveSubscription, stopRenewing } from "../settling/plan.ts";
import { periodOf } from "./calendar.ts";

/** The buyer, the site or staff stop the next renewal. What is paid lasts until its end. */
export const cancelRenewal = (id: string, why = "The buyer stopped it.") =>
  again(
    Effect.gen(function* () {
      const books = yield* Books;
      const one = yield* books.subscription(id);
      if (!one?.renews || one.replacedBy !== null) return;
      if (one.state !== "active" && one.state !== "waiting") return;
      const news = yield* nameFor("news", one.id, "cancelled", one.version);
      yield* books.batch([
        ...(yield* stopRenewing(books, one)),
        books.news(news, "cancelled", { subscription: one.id }, {}),
        yield* actAt("news", news),
        books.tell({ subscription: one.id }, `It won't renew. ${why}`),
      ]);
    }),
  );

/** The buyer changes their mind before the end. */
export const renewAfterAll = (id: string) =>
  again(
    Effect.gen(function* () {
      const books = yield* Books;
      const one = yield* books.subscription(id);
      if (!one || one.renews || one.replacedBy !== null || one.paidUntil <= books.now) return;
      if (one.state !== "active" && one.state !== "waiting") return;
      const access = yield* Access;
      yield* books.batch([
        books.unchanged("payments_subscriptions", one),
        ...(yield* saveSubscription(books, one, { renews: true })),
        ...(one.accountId !== null && one.opens && one.state === "active"
          ? yield* access.change(
              reasonFor(one.accountId, one.id),
              periodOf({ ...one, renews: true }),
            )
          : []),
        books.tell({ subscription: one.id }, "The buyer keeps it after all."),
      ]);
    }),
  );
