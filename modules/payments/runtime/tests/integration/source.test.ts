import { expect, it } from "@effect/vitest";
import { openDatabase } from "@repo/runtime-context";
import { env } from "cloudflare:workers";
import { Effect } from "effect";

import { customers, ready, storefront } from "../storefront.ts";
import { priceSeat, tickets } from "../tickets.ts";

const boxOffice = Effect.gen(function* () {
  const site = yield* storefront({ replacement: tickets });
  const seat = Effect.fnUntraced(function* (userId: string, name?: string) {
    const customerId = yield* customers.resolve(userId);
    return yield* priceSeat(openDatabase(env.DB), { userId, customerId }, "B12", name);
  });
  return { ...site, seat, kim: yield* seat("kim"), sam: yield* seat("sam") };
});

it.effect("another author's module can price a sale, and sells each seat once", () =>
  Effect.gen(function* () {
    const { checkout, merchant, kim, sam } = yield* boxOffice;
    const { checkoutId } = yield* ready(checkout.confirm(kim));
    expect(yield* checkout.confirm(sam)).toMatchObject({ status: "blocked" });
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* checkout.work();
    expect(yield* checkout.get(checkoutId)).toMatchObject({
      delivery: "done",
      needs: ["tickets", "orders"],
      amount: 1200,
    });
  }),
);

it.effect("nobody can pay for a seat with a name that no order would accept", () =>
  Effect.gen(function* () {
    const { checkout, merchant, seat } = yield* boxOffice;
    for (const name of ["", " ", "Kim "])
      expect(yield* checkout.confirm(yield* seat("kim", name))).toEqual({ status: "incomplete" });
    expect(merchant.sessions.size).toBe(0);
  }),
);

it.effect("a late payment for a seat that someone else took since is left for a refund", () =>
  Effect.gen(function* () {
    const { checkout, merchant, kim, sam } = yield* boxOffice;
    const late = yield* ready(checkout.confirm(kim));
    yield* checkout.cancel(kim);
    const taken = yield* ready(checkout.confirm(sam));
    for (const { checkoutId } of [taken, late]) {
      merchant.pay(checkoutId);
      yield* checkout.webhook(merchant.notice(checkoutId));
    }
    yield* checkout.work();
    expect(yield* checkout.get(taken.checkoutId)).toMatchObject({ delivery: "done" });
    expect(yield* checkout.get(late.checkoutId)).toMatchObject({ delivery: "pending" });
  }),
);
