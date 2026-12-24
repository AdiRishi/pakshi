import { expect, it } from "@effect/vitest";
import { Merchant } from "@repo/store-fixture";
import { Effect } from "effect";
import * as TestClock from "effect/testing/TestClock";

import { access, buyer, map, ready, recording, storefront } from "../storefront.ts";

const paid = Effect.gen(function* () {
  const { checkout, merchant, deploy } = yield* storefront();
  const { checkoutId } = yield* ready(checkout.start(recording));
  merchant.pay(checkoutId, "charge-1");
  yield* checkout.webhook(merchant.notice(checkoutId));
  yield* checkout.drain();
  const request = { checkoutId, amount: 800, idempotencyKey: "return-1" };
  const canListen = access.has("kim", "harbour-loop");
  return { checkout, merchant, deploy, request, checkoutId, canListen };
});

it.effect("access survives partial refunds and ends with the one that completes them", () =>
  Effect.gen(function* () {
    const { checkout, merchant, deploy, request, checkoutId, canListen } = yield* paid;
    const partial = { ...request, amount: 200 };
    expect(yield* checkout.refund(partial)).toEqual({ status: "succeeded", refunded: 200 });
    expect(yield* checkout.refund(request)).toEqual({ status: "conflict" });
    yield* checkout.drain();
    expect(yield* canListen).toBe(true);
    const switched = yield* deploy({ merchants: [new Merchant("second"), merchant] });
    const balance = { ...request, amount: 600, idempotencyKey: "return-2" };
    expect(yield* switched.refund(balance)).toEqual({ status: "succeeded", refunded: 800 });
    yield* switched.drain();
    expect(yield* canListen).toBe(false);
    expect(yield* switched.status({ checkoutId, buyer })).toMatchObject({
      status: "paid",
      refunded: 800,
    });
    expect(yield* switched.refund(partial)).toEqual({ status: "succeeded", refunded: 800 });
    expect(merchant.issued.size).toBe(2);
  }),
);

it.effect("a refund cannot be larger than what is left of the charge", () =>
  Effect.gen(function* () {
    const { checkout, merchant, request, checkoutId } = yield* paid;
    yield* checkout.refund({ ...request, amount: 200 });
    yield* checkout.drain();
    const next = { checkoutId, idempotencyKey: "return-2" };
    expect(yield* checkout.refund({ ...next, amount: 601 })).toEqual({ status: "excess" });
    expect(merchant.issued.size).toBe(1);
    expect(yield* checkout.refund({ ...next, amount: 600 })).toEqual({
      status: "succeeded",
      refunded: 800,
    });
  }),
);

it.effect("a lost refund reply reuses its original reference and creation time", () =>
  Effect.gen(function* () {
    const { checkout, merchant, request, canListen } = yield* paid;
    merchant.loseRefundReply = true;
    expect(yield* checkout.refund(request)).toEqual({ status: "pending", refunded: 0 });
    yield* TestClock.adjust("1 hour");
    expect(yield* checkout.refund({ ...request, idempotencyKey: "second" })).toEqual({
      status: "conflict",
    });
    yield* checkout.drain();
    expect(yield* checkout.refund(request)).toEqual({ status: "succeeded", refunded: 800 });
    expect(merchant.issued.size).toBe(1);
    expect(yield* canListen).toBe(false);
  }),
);

it.effect("concurrent full refunds spend the money once", () =>
  Effect.gen(function* () {
    const { checkout, merchant, request } = yield* paid;
    const replies = yield* Effect.all(
      Array.from({ length: 5 }, () => checkout.refund(request)),
      { concurrency: "unbounded" },
    );
    for (const { status } of replies) expect(["pending", "succeeded"]).toContain(status);
    expect(yield* checkout.refund(request)).toEqual({ status: "succeeded", refunded: 800 });
    expect(yield* checkout.refund({ ...request, idempotencyKey: "another" })).toEqual({
      status: "excess",
    });
    expect(merchant.issued.size).toBe(1);
  }),
);

const view = { language: "en", timeZone: "UTC" };
/** Date, kind, amount and the provider's reference of each row that one payment has in the file. */
const moved = Effect.fnUntraced(function* (
  { download }: Effect.Success<typeof paid>["checkout"],
  checkoutId: string,
) {
  const [, ...lines] = (yield* download("payments", "export", view)).trimEnd().split("\r\n");
  return lines
    .map((line) => line.replaceAll('"', "").split(","))
    .filter((row) => row.includes(checkoutId))
    .map(([at, kind, amount, ...row]) => [at, kind, amount, row[7]]);
});

it.effect(
  "the file for the bookkeeper gains a row each time money moves, and never loses one",
  () =>
    Effect.gen(function* () {
      const { checkout, merchant, request, checkoutId } = yield* paid;
      yield* ready(checkout.start({ ...recording, idempotencyKey: "never-paid" }));
      const goods = yield* ready(checkout.start(map));
      yield* TestClock.adjust("10 minutes");
      merchant.pay(goods.checkoutId, "charge-2");
      yield* checkout.webhook(merchant.notice(goods.checkoutId));
      yield* checkout.drain();

      merchant.nextStatus = "pending";
      yield* checkout.refund({ ...request, amount: 200 });
      const [refund] = [...merchant.issued.values()];
      const dispute = { id: "dp_1", kind: "dispute", amount: 600 } as const;
      yield* checkout.webhook(merchant.reverse(checkoutId, { ...dispute, status: "pending" }));
      yield* checkout.work();
      const rows = [["1970-01-01 00:00:00", "payment", "8", "charge-1"]];
      expect(yield* moved(checkout, checkoutId)).toEqual(rows);

      yield* TestClock.adjust("40 days");
      merchant.reported = { status: "succeeded" };
      yield* checkout.webhook(merchant.reverse(checkoutId, { ...dispute, status: "succeeded" }));
      yield* checkout.work();
      rows.push(
        ["1970-02-10 00:10:00", "refund", "-2", refund?.result.id ?? ""],
        ["1970-02-10 00:10:00", "dispute", "-6", "dp_1"],
      );
      expect(yield* moved(checkout, checkoutId)).toEqual(rows);

      yield* TestClock.adjust("60 days");
      merchant.reported = { status: "failed" };
      yield* checkout.webhook(merchant.reverse(checkoutId, { ...dispute, status: "failed" }));
      yield* checkout.work();
      const later = yield* moved(checkout, checkoutId);
      expect(later).toEqual(expect.arrayContaining(rows));
      expect(later).toContainEqual([
        "1970-04-11 00:10:00",
        "refund returned",
        "2",
        refund?.result.id,
      ]);
      expect(later).toContainEqual(["1970-04-11 00:10:00", "dispute won", "6", "dp_1"]);
      expect(later).toHaveLength(5);

      expect(yield* moved(checkout, goods.checkoutId)).toEqual([
        ["1970-01-01 00:10:00", "payment", "5", "charge-2"],
      ]);
      expect(yield* checkout.download("orders", "export", view)).toContain('"charge-2"');
    }),
);

it.effect("a provider's date survives a restore, and an impossible one stops nothing", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const { checkoutId } = yield* ready(checkout.start(recording));
    merchant.pay(checkoutId, "charge-1");
    Object.assign(merchant.session(checkoutId).current, { paidAt: 0.5 });
    yield* TestClock.adjust("1 hour");
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* checkout.work();
    const returnedAt = Date.UTC(1970, 0, 3);
    const refund = { id: "re_1", kind: "refund", amount: 800, status: "succeeded" } as const;
    merchant.reverse(checkoutId, { ...refund, returnedAt });
    yield* TestClock.adjust("20 days");
    yield* checkout.reconcile(checkoutId);
    expect(yield* moved(checkout, checkoutId)).toEqual([
      ["1970-01-01 01:00:00", "payment", "8", "charge-1"],
      ["1970-01-03 00:00:00", "refund", "-8", "re_1"],
    ]);
  }),
);
