import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import type { Note } from "../books/story.ts";
import { announce } from "../receipts/announce.ts";
import { changeAccess } from "./access.ts";
import { periodOf } from "./calendar.ts";
import { endNow } from "./over.ts";
import { saveSubscription } from "./saving.ts";
import { stopRenewing } from "./stop.ts";

/** The buyer, the site or staff stop the next renewal. What is paid lasts until its end. */
export const cancelRenewal = (id: string, why: Note = { _tag: "stopped", by: "buyer" }) =>
  again(
    Effect.gen(function* () {
      const { save, subscriptions, note } = yield* Books;
      const one = yield* subscriptions.one(id);
      if (!one?.renews || one.replacedBy !== null) return;
      if (one.state !== "active" && one.state !== "waiting") return;
      const about = { subscription: one.id };
      yield* save(
        together(
          yield* stopRenewing(one),
          yield* announce("cancelled", [one.id, one.version], about),
          yield* note(about, why),
        ),
      );
    }),
  );

/** It is over now, and no money goes back. The clock does the rest, as for any that is over. */
export const endAtOnce = (id: string, why: Note) =>
  again(
    Effect.gen(function* () {
      const { save, subscriptions, note } = yield* Books;
      const one = yield* subscriptions.one(id);
      if (one?.state !== "active" && one?.state !== "waiting") return;
      yield* save(
        together(yield* endNow(one, "removed"), yield* note({ subscription: one.id }, why)),
      );
    }),
  );

/** The buyer changes their mind before the end. */
export const renewAfterAll = (id: string) =>
  again(
    Effect.gen(function* () {
      const { save, subscriptions, note } = yield* Books;
      const one = yield* subscriptions.one(id);
      if (!one || one.renews || one.replacedBy !== null) return;
      if (one.paidUntil <= (yield* Clock.currentTimeMillis)) return;
      if (one.state !== "active" && one.state !== "waiting") return;
      yield* save(
        together(
          yield* saveSubscription(one, { renews: true }),
          one.state === "active" && (yield* changeAccess(one, periodOf({ ...one, renews: true }))),
          yield* note({ subscription: one.id }, { _tag: "kept" }),
        ),
      );
    }),
  );
