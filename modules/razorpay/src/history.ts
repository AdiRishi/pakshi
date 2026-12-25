import type { History } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import type { RazorpayApi } from "./api.ts";
import { ours } from "./currencies.ts";
import { Disputes, Orders, ourNotes, Payers, TakenFrom } from "./objects.ts";

const pageSize = 100;

const allPages = <Item, Error>(
  read: (skip: number) => Effect.Effect<readonly Item[], Error>,
): Effect.Effect<readonly Item[], Error> =>
  Stream.paginate(0, (skip) =>
    read(skip).pipe(
      Effect.map((items) => {
        const next = items.length < pageSize ? Option.none() : Option.some(skip + pageSize);
        return [items, next] as const;
      }),
    ),
  ).pipe(Stream.runCollect);

/** Everything with a name of Pakshi's that was made since a time. A paid order stays paid. */
export const history = (api: RazorpayApi) =>
  Effect.fn("Razorpay.history")(function* (since: Date) {
    const from = Math.floor(since.getTime() / 1000);
    const pageAt = (skip: number) => ({ from, count: pageSize, skip });
    const [orders, payments, refunds, disputes] = yield* Effect.all(
      [
        allPages((skip) =>
          Effect.map(api.get("orders", Orders, pageAt(skip)), ({ items }) => items),
        ),
        allPages((skip) =>
          Effect.map(api.get("payments", Payers, pageAt(skip)), ({ items }) => items),
        ),
        allPages((skip) =>
          Effect.map(api.get("refunds", TakenFrom, pageAt(skip)), ({ items }) => items),
        ),
        allPages((skip) =>
          Effect.map(api.get("disputes", Disputes, pageAt(skip)), ({ items = [] }) => items),
        ),
      ],
      { concurrency: "unbounded" },
    );
    const payers = new Map(payments.map(({ order_id: order, email }) => [order, email]));
    const paid = orders.flatMap(
      ({ id: order, status, notes = {}, amount, currency }): History["paid"] => {
        const { pakshi_checkout: checkout, pakshi_charge: charge } = ourNotes(notes);
        const id = checkout ?? charge;
        if (status !== "paid" || id === undefined) return [];
        const about = checkout === undefined ? "charge" : "checkout";
        return [
          {
            about,
            id,
            reference: null,
            amount: ours(amount, currency),
            email: payers.get(order) ?? null,
          },
        ];
      },
    );
    const takenBack = [...refunds, ...disputes].map(({ payment_id: id }) => id);
    return { paid, takenBack: [...new Set(takenBack)] };
  });
